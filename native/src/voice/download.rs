//! Téléchargement vérifié des fichiers de la dictée, et installation du moteur.
//!
//! Chaque fichier arrive d'abord dans un `.part`. Une interruption (annulation, coupure
//! réseau) le laisse en place : le téléchargement suivant reprend à sa taille avec un en-tête
//! `Range`, ou repart de zéro si le serveur l'ignore. Le `.part` n'est renommé qu'une fois la
//! taille et l'empreinte SHA-256 conformes à l'épinglage ; une empreinte fausse le supprime.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use sha2::{Digest, Sha256};

use super::assets::{
    Asset, ENGINE_ARCHIVE, Layout, MARKER_NAME, has_required_files, is_engine_file,
};

/// Taille des blocs lus sur le réseau : la progression et l'annulation sont vérifiées entre deux.
const CHUNK: usize = 64 * 1024;

#[derive(Debug)]
pub enum DownloadError {
    /// L'utilisateur a annulé ; le `.part` est gardé pour reprendre.
    Cancelled,
    Network(String),
    /// Taille ou empreinte différente de l'épinglage : le fichier a été supprimé.
    Integrity(&'static str),
    Archive(String),
    Io(io::Error),
}

impl From<io::Error> for DownloadError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl DownloadError {
    /// Message en français, affichable tel quel.
    pub fn message(&self) -> String {
        match self {
            Self::Cancelled => "Téléchargement annulé.".to_owned(),
            Self::Network(detail) => format!(
                "Le téléchargement a échoué ({detail}). Vérifiez la connexion à Internet puis réessayez : il reprendra où il s’est arrêté."
            ),
            Self::Integrity(file) => format!(
                "Le fichier {file} reçu ne correspond pas à l’empreinte attendue : il a été supprimé. Réessayez le téléchargement."
            ),
            Self::Archive(detail) => {
                format!("L’archive de whisper.cpp est inutilisable : {detail}.")
            }
            Self::Io(error) => {
                format!("Écriture impossible dans le dossier de la dictée : {error}.")
            }
        }
    }
}

/// Client HTTP des téléchargements. Pas de délai global (148 Mo sur une connexion lente
/// prennent du temps), mais une lecture figée plus de 30 s interrompt le transfert.
pub fn agent() -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_per_read(Some(Duration::from_secs(30)))
        .user_agent(concat!("Lutin/", env!("CARGO_PKG_VERSION")))
        .build();
    ureq::Agent::new_with_config(config)
}

/// Empreinte en hexadécimal minuscule, la forme des constantes épinglées.
pub fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes
        .iter()
        .fold(String::with_capacity(bytes.len() * 2), |mut out, byte| {
            let _ = write!(out, "{byte:02x}");
            out
        })
}

/// Hache tout ce qu'un lecteur fournit.
fn hash_reader(mut reader: impl Read, hasher: &mut Sha256) -> io::Result<u64> {
    let mut buffer = vec![0u8; CHUNK];
    let mut total = 0;
    loop {
        let read = match reader.read(&mut buffer) {
            Ok(0) => return Ok(total),
            Ok(read) => read,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error),
        };
        hasher.update(&buffer[..read]);
        total += read as u64;
    }
}

/// SHA-256 d'un fichier entier.
pub fn sha256_file(path: &Path) -> io::Result<String> {
    let mut hasher = Sha256::new();
    hash_reader(File::open(path)?, &mut hasher)?;
    Ok(hex(&hasher.finalize()))
}

/// Début annoncé par un en-tête `Content-Range: bytes 100-199/200`.
pub fn content_range_start(header: &str) -> Option<u64> {
    let range = header.trim().strip_prefix("bytes")?.trim_start();
    let (start, _) = range.split_once('-')?;
    start.trim().parse().ok()
}

/// Recopie `reader` à la suite du fichier en tenant le hachage et la progression à jour.
/// `received` : octets déjà présents ; renvoie le nouveau total. L'annulation laisse le
/// fichier en l'état (tout ce qui a été reçu y est écrit).
pub fn copy_stream(
    mut reader: impl Read,
    file: &mut impl Write,
    hasher: &mut Sha256,
    mut received: u64,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u64),
) -> Result<u64, DownloadError> {
    let mut buffer = vec![0u8; CHUNK];
    loop {
        if cancel.load(Ordering::Relaxed) {
            file.flush()?;
            return Err(DownloadError::Cancelled);
        }
        let read = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => read,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => {
                file.flush()?;
                return Err(DownloadError::Network(error.to_string()));
            }
        };
        file.write_all(&buffer[..read])?;
        hasher.update(&buffer[..read]);
        received += read as u64;
        progress(received);
    }
    file.flush()?;
    Ok(received)
}

/// Vérifie un `.part` complet et le renomme ; le supprime si son contenu est faux.
pub fn finish(
    asset: &Asset,
    partial: &Path,
    received: u64,
    digest: &str,
    dest: &Path,
) -> Result<(), DownloadError> {
    if received < asset.size {
        // Connexion close avant la fin : on garde ce qui est arrivé pour reprendre.
        return Err(DownloadError::Network(
            "connexion interrompue avant la fin du fichier".to_owned(),
        ));
    }
    if received != asset.size || digest != asset.sha256 {
        fs::remove_file(partial)?;
        return Err(DownloadError::Integrity(asset.file_name));
    }
    // Sous Windows, `rename` remplace un éventuel fichier du même nom : l'opération est atomique.
    fs::rename(partial, dest)?;
    Ok(())
}

/// Télécharge `asset` vers `dest` en passant par `partial`. `progress` reçoit le nombre
/// d'octets du fichier déjà disponibles (reprise comprise).
pub fn fetch(
    agent: &ureq::Agent,
    asset: &Asset,
    partial: &Path,
    dest: &Path,
    cancel: &AtomicBool,
    progress: &mut dyn FnMut(u64),
) -> Result<(), DownloadError> {
    let mut have = fs::metadata(partial).map(|meta| meta.len()).unwrap_or(0);
    if have > asset.size {
        fs::remove_file(partial)?;
        have = 0;
    }
    let mut hasher = Sha256::new();
    if have > 0 {
        hash_reader(File::open(partial)?.take(have), &mut hasher)?;
    }
    progress(have);

    if have < asset.size {
        let mut request = agent.get(asset.url);
        if have > 0 {
            request = request.header("Range", format!("bytes={have}-"));
        }
        let response = request.call().map_err(|error| match error {
            // Reprise refusée : le `.part` ne correspond plus à rien côté serveur.
            ureq::Error::StatusCode(416) => {
                let _ = fs::remove_file(partial);
                DownloadError::Network("reprise refusée par le serveur".to_owned())
            }
            ureq::Error::StatusCode(code) => DownloadError::Network(format!("réponse HTTP {code}")),
            other => DownloadError::Network(other.to_string()),
        })?;
        let resumed = have > 0
            && response.status().as_u16() == 206
            && response
                .headers()
                .get("content-range")
                .and_then(|value| value.to_str().ok())
                .and_then(content_range_start)
                == Some(have);
        if !resumed && have > 0 {
            // Le serveur renvoie le fichier entier : on repart de zéro.
            have = 0;
            hasher = Sha256::new();
            progress(0);
        }
        let mut file = OpenOptions::new()
            .create(true)
            .write(true)
            .append(resumed)
            .truncate(!resumed)
            .open(partial)?;
        // Un octet de plus que prévu suffit à savoir que le fichier n'est pas le bon.
        let reader = response
            .into_body()
            .into_with_config()
            .limit(asset.size - have + 1)
            .reader();
        have = copy_stream(reader, &mut file, &mut hasher, have, cancel, progress)?;
        file.sync_all()?;
    }
    finish(asset, partial, have, &hex(&hasher.finalize()), dest)
}

fn remove_dir_if_exists(path: &Path) -> io::Result<()> {
    match fs::remove_dir_all(path) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// Extrait de l'archive les seuls fichiers du moteur, à plat dans `dest`. Renvoie leurs noms.
pub fn extract_engine(archive: &Path, dest: &Path) -> Result<Vec<String>, DownloadError> {
    let archive_error = |error: zip::result::ZipError| DownloadError::Archive(error.to_string());
    let mut zip = zip::ZipArchive::new(File::open(archive)?).map_err(archive_error)?;
    let mut names = Vec::new();
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(archive_error)?;
        if !entry.is_file() {
            continue;
        }
        // Seul le dernier composant du chemin compte, et seulement s'il figure dans la liste :
        // une entrée piégée (`..\..\x.dll`) ne peut rien écrire hors de `dest`.
        let Some(name) = entry.enclosed_name().and_then(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(str::to_owned)
        }) else {
            continue;
        };
        if !is_engine_file(&name)
            || names
                .iter()
                .any(|seen: &String| seen.eq_ignore_ascii_case(&name))
        {
            continue;
        }
        let mut out = File::create(dest.join(&name))?;
        io::copy(&mut entry, &mut out)?;
        names.push(name);
    }
    if !has_required_files(&names) {
        return Err(DownloadError::Archive(
            "whisper-cli.exe ou l’une de ses bibliothèques manque".to_owned(),
        ));
    }
    Ok(names)
}

/// Installe le moteur depuis l'archive vérifiée : extraction dans `bin.tmp`, témoin écrit en
/// dernier, puis bascule vers `bin`. Une coupure en route laisse au pire un `bin.tmp`
/// incomplet, nettoyé à la tentative suivante ; l'archive n'est supprimée qu'à la fin.
pub fn install_engine(layout: &Layout, archive: &Path) -> Result<(), DownloadError> {
    let staging = layout.staging_dir();
    remove_dir_if_exists(&staging)?;
    fs::create_dir_all(&staging)?;
    extract_engine(archive, &staging)?;
    fs::write(staging.join(MARKER_NAME), ENGINE_ARCHIVE.sha256)?;
    remove_dir_if_exists(&layout.bin_dir())?;
    fs::rename(&staging, layout.bin_dir())?;
    fs::remove_file(archive)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    use zip::write::SimpleFileOptions;

    fn temp_root(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("lutin-whisper-dl-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn sha(bytes: &[u8]) -> String {
        hex(&Sha256::digest(bytes))
    }

    /// Un `Asset` de test : les champs `&'static` viennent de chaînes volontairement fuitées.
    fn asset_for(bytes: &[u8]) -> Asset {
        Asset {
            file_name: "essai.bin",
            url: "https://exemple.invalid/essai.bin",
            size: bytes.len() as u64,
            sha256: Box::leak(sha(bytes).into_boxed_str()),
        }
    }

    #[test]
    fn hexadecimal_minuscule() {
        assert_eq!(hex(&[0x00, 0x0f, 0xab, 0xff]), "000fabff");
        assert_eq!(
            sha(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn empreinte_d_un_fichier() {
        let root = temp_root("sha");
        let path = root.join("f");
        fs::write(&path, b"abc").unwrap();
        assert_eq!(sha256_file(&path).unwrap(), sha(b"abc"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn lit_le_debut_d_un_content_range() {
        assert_eq!(content_range_start("bytes 100-199/200"), Some(100));
        assert_eq!(content_range_start("bytes 0-0/1"), Some(0));
        assert_eq!(content_range_start("  bytes   42-*/  "), Some(42));
        assert_eq!(content_range_start("bytes */200"), None);
        assert_eq!(content_range_start("items 1-2/3"), None);
    }

    #[test]
    fn copie_hache_et_signale_la_progression() {
        let data = vec![7u8; CHUNK * 2 + 10];
        let mut out = Vec::new();
        let mut hasher = Sha256::new();
        let mut seen = Vec::new();
        let total = copy_stream(
            data.as_slice(),
            &mut out,
            &mut hasher,
            5,
            &AtomicBool::new(false),
            &mut |n| seen.push(n),
        )
        .unwrap();
        assert_eq!(total, 5 + data.len() as u64);
        assert_eq!(out, data);
        assert_eq!(hex(&hasher.finalize()), sha(&data));
        assert_eq!(seen.last(), Some(&total));
        assert!(seen.windows(2).all(|pair| pair[0] < pair[1]));
    }

    #[test]
    fn l_annulation_arrete_la_copie() {
        let mut out = Vec::new();
        let result = copy_stream(
            [1u8; 100].as_slice(),
            &mut out,
            &mut Sha256::new(),
            0,
            &AtomicBool::new(true),
            &mut |_| (),
        );
        assert!(matches!(result, Err(DownloadError::Cancelled)));
        assert!(out.is_empty());
    }

    #[test]
    fn une_reprise_donne_la_meme_empreinte_qu_un_trait() {
        // Le hachage d'une reprise combine le début relu sur disque et la suite reçue.
        let data: Vec<u8> = (0..=255u8).cycle().take(200_000).collect();
        let (start, rest) = data.split_at(70_000);
        let mut hasher = Sha256::new();
        hash_reader(start, &mut hasher).unwrap();
        let mut out = start.to_vec();
        copy_stream(
            rest,
            &mut out,
            &mut hasher,
            start.len() as u64,
            &AtomicBool::new(false),
            &mut |_| (),
        )
        .unwrap();
        assert_eq!(hex(&hasher.finalize()), sha(&data));
    }

    #[test]
    fn finish_renomme_un_fichier_conforme() {
        let root = temp_root("finish-ok");
        let (partial, dest) = (root.join("essai.bin.part"), root.join("essai.bin"));
        fs::write(&partial, b"contenu").unwrap();
        let asset = asset_for(b"contenu");
        finish(&asset, &partial, 7, asset.sha256, &dest).unwrap();
        assert!(!partial.exists());
        assert_eq!(fs::read(&dest).unwrap(), b"contenu");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finish_supprime_un_fichier_corrompu() {
        let root = temp_root("finish-bad");
        let (partial, dest) = (root.join("essai.bin.part"), root.join("essai.bin"));
        fs::write(&partial, b"CONTENU").unwrap();
        let asset = asset_for(b"contenu");
        let result = finish(&asset, &partial, 7, &sha(b"CONTENU"), &dest);
        assert!(matches!(result, Err(DownloadError::Integrity("essai.bin"))));
        assert!(!partial.exists() && !dest.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn finish_garde_un_fichier_incomplet_pour_reprendre() {
        let root = temp_root("finish-short");
        let (partial, dest) = (root.join("essai.bin.part"), root.join("essai.bin"));
        fs::write(&partial, b"cont").unwrap();
        let asset = asset_for(b"contenu");
        assert!(matches!(
            finish(&asset, &partial, 4, &sha(b"cont"), &dest),
            Err(DownloadError::Network(_))
        ));
        assert!(partial.exists() && !dest.exists());
        fs::remove_dir_all(root).unwrap();
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let mut writer = zip::ZipWriter::new(File::create(path).unwrap());
        let options =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, data) in entries {
            writer.start_file(*name, options).unwrap();
            writer.write_all(data).unwrap();
        }
        writer.finish().unwrap();
    }

    const ENGINE_ENTRIES: [(&str, &[u8]); 7] = [
        ("Release/whisper-cli.exe", b"exe"),
        ("Release/whisper.dll", b"w"),
        ("Release/ggml.dll", b"g"),
        ("Release/ggml-base.dll", b"gb"),
        ("Release/ggml-cpu-haswell.dll", b"h"),
        ("Release/SDL2.dll", b"sdl"),
        ("Release/whisper-server.exe", b"srv"),
    ];

    #[test]
    fn extrait_seulement_le_moteur_a_plat() {
        let root = temp_root("extract");
        let archive = root.join("a.zip");
        write_zip(&archive, &ENGINE_ENTRIES);
        let dest = root.join("out");
        fs::create_dir_all(&dest).unwrap();
        let mut names = extract_engine(&archive, &dest).unwrap();
        names.sort();
        assert_eq!(
            names,
            [
                "ggml-base.dll",
                "ggml-cpu-haswell.dll",
                "ggml.dll",
                "whisper-cli.exe",
                "whisper.dll"
            ]
        );
        assert_eq!(fs::read(dest.join("whisper-cli.exe")).unwrap(), b"exe");
        assert!(!dest.join("SDL2.dll").exists());
        assert!(!dest.join("Release").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn refuse_une_archive_incomplete() {
        let root = temp_root("extract-missing");
        let archive = root.join("a.zip");
        write_zip(&archive, &ENGINE_ENTRIES[1..]);
        let result = extract_engine(&archive, &root);
        assert!(matches!(result, Err(DownloadError::Archive(_))));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn ignore_les_chemins_qui_sortent_du_dossier() {
        let root = temp_root("extract-escape");
        let archive = root.join("a.zip");
        let mut entries = ENGINE_ENTRIES.to_vec();
        entries.push(("../../ggml-cpu-evil.dll", b"x"));
        write_zip(&archive, &entries);
        let dest = root.join("out");
        fs::create_dir_all(&dest).unwrap();
        let names = extract_engine(&archive, &dest).unwrap();
        assert!(!names.iter().any(|name| name.contains("evil")));
        assert!(!root.join("ggml-cpu-evil.dll").exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn installe_le_moteur_avec_son_temoin() {
        let root = temp_root("install");
        let layout = Layout::new(root.clone());
        let archive = root.join("whisper-bin-x64.zip");
        write_zip(&archive, &ENGINE_ENTRIES);
        // Restes d'une installation précédente interrompue.
        fs::create_dir_all(layout.staging_dir()).unwrap();
        fs::write(layout.staging_dir().join("vieux.dll"), b"v").unwrap();
        install_engine(&layout, &archive).unwrap();
        assert!(layout.engine_ready());
        assert!(!layout.staging_dir().exists());
        assert!(!archive.exists());
        assert!(!layout.bin_dir().join("vieux.dll").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
