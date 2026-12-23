//! Ce que la dictée télécharge, et où elle le range.
//!
//! Tout est épinglé : adresse, taille et empreinte SHA-256. Une nouvelle version de
//! whisper.cpp ou du modèle ne s'installe donc qu'en modifiant ce fichier, jamais parce que
//! le serveur distant a changé de contenu.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Un fichier à télécharger.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Asset {
    /// Nom du fichier une fois téléchargé, dans le dossier de la dictée.
    pub file_name: &'static str,
    pub url: &'static str,
    pub size: u64,
    /// SHA-256 en hexadécimal minuscule.
    pub sha256: &'static str,
}

/// Version de whisper.cpp affichée dans les réglages.
pub const ENGINE_VERSION: &str = "1.9.6";

/// Archive Windows x64 (processeur seul) de whisper.cpp 1.9.6. Les versions stables du dépôt
/// ne portent aucun binaire : la note de version renvoie à la construction b5907, d'où
/// l'adresse. Empreinte mesurée au téléchargement, identique à celle que GitHub publie pour
/// ce fichier.
pub const ENGINE_ARCHIVE: Asset = Asset {
    file_name: "whisper-bin-x64.zip",
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-bin-x64.zip",
    size: 9_168_428,
    sha256: "ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b",
};

/// Modèle multilingue « base » (le français y est bien reconnu pour sa taille). Adresse
/// épinglée sur un commit du dépôt Hugging Face ; empreinte identique à celle des
/// métadonnées LFS publiées pour ce fichier.
pub const MODEL: Asset = Asset {
    file_name: "ggml-base.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin",
    size: 147_951_465,
    sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
};

/// L'exécutable lancé pour chaque transcription.
pub const CLI_NAME: &str = "whisper-cli.exe";

/// Témoin d'installation du moteur, dans le dossier `bin`.
pub const MARKER_NAME: &str = "installed.txt";

/// Bibliothèques sans lesquelles `whisper-cli.exe` ne démarre pas.
const REQUIRED_LIBRARIES: [&str; 3] = ["whisper.dll", "ggml.dll", "ggml-base.dll"];

/// Fichiers de l'archive à garder : l'exécutable et les bibliothèques qu'il charge. Les
/// `ggml-cpu-*.dll` sont toutes conservées : ggml choisit au lancement celle qui convient au
/// processeur (AVX2, AVX-512…). Le reste (autres outils, tests, SDL2, llama) est ignoré.
pub fn is_engine_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower == CLI_NAME
        || REQUIRED_LIBRARIES.contains(&lower.as_str())
        || (lower.starts_with("ggml-cpu-") && lower.ends_with(".dll"))
}

/// Les fichiers extraits suffisent-ils à lancer le moteur ?
pub fn has_required_files(names: &[String]) -> bool {
    let has = |wanted: &str| names.iter().any(|name| name.eq_ignore_ascii_case(wanted));
    has(CLI_NAME)
        && REQUIRED_LIBRARIES.iter().all(|library| has(library))
        && names
            .iter()
            .any(|name| name.to_ascii_lowercase().starts_with("ggml-cpu-"))
}

/// Disposition du dossier de la dictée (`app_local_data_dir()/whisper`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Layout {
    root: PathBuf,
}

impl Layout {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Le moteur installé : `whisper-cli.exe`, ses DLL et le témoin de version.
    pub fn bin_dir(&self) -> PathBuf {
        self.root.join("bin")
    }

    /// Le moteur en cours d'extraction ; renommé en `bin` une fois complet.
    pub fn staging_dir(&self) -> PathBuf {
        self.root.join("bin.tmp")
    }

    pub fn cli(&self) -> PathBuf {
        self.bin_dir().join(CLI_NAME)
    }

    /// Témoin écrit en dernier dans `bin` : il porte l'empreinte de l'archive installée.
    /// Sans lui (extraction interrompue, autre version), le moteur est à réinstaller.
    pub fn marker(&self) -> PathBuf {
        self.bin_dir().join(MARKER_NAME)
    }

    pub fn model(&self) -> PathBuf {
        self.root.join(MODEL.file_name)
    }

    /// Fichier final d'un téléchargement (l'archive n'y reste que le temps de l'extraire).
    pub fn download(&self, asset: &Asset) -> PathBuf {
        self.root.join(asset.file_name)
    }

    /// Téléchargement en cours ou interrompu : renommé une fois l'empreinte vérifiée, il
    /// sert aussi à reprendre là où l'on s'était arrêté.
    pub fn partial(&self, asset: &Asset) -> PathBuf {
        self.root.join(format!("{}.part", asset.file_name))
    }

    /// Fichiers temporaires des transcriptions (WAV reçu, texte produit).
    pub fn work_dir(&self) -> PathBuf {
        self.root.join("work")
    }

    /// Le moteur est installé dans la version épinglée.
    pub fn engine_ready(&self) -> bool {
        self.cli().is_file()
            && fs::read_to_string(self.marker())
                .is_ok_and(|content| content.trim() == ENGINE_ARCHIVE.sha256)
    }

    /// Le modèle est en place. Il n'arrive à ce nom qu'après vérification de son empreinte :
    /// la taille suffit ici à écarter un fichier tronqué ou remplacé par mégarde.
    pub fn model_ready(&self) -> bool {
        fs::metadata(self.model()).is_ok_and(|meta| meta.is_file() && meta.len() == MODEL.size)
    }
}

/// Place occupée par un dossier, sous-dossiers compris. Un dossier absent pèse zéro.
pub fn disk_usage(path: &Path) -> io::Result<u64> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
        Err(error) => return Err(error),
    };
    if !meta.is_dir() {
        return Ok(meta.len());
    }
    let mut total = 0;
    for entry in fs::read_dir(path)? {
        total += disk_usage(&entry?.path())?;
    }
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "lutin-whisper-assets-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn empreintes_epinglees_bien_formees() {
        for asset in [ENGINE_ARCHIVE, MODEL] {
            assert_eq!(asset.sha256.len(), 64, "{}", asset.file_name);
            assert!(
                asset
                    .sha256
                    .chars()
                    .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
            );
            assert!(asset.url.starts_with("https://"));
            assert!(asset.url.ends_with(asset.file_name));
            assert!(asset.size > 0);
        }
    }

    #[test]
    fn ne_garde_que_le_moteur_et_ses_bibliotheques() {
        for kept in [
            "whisper-cli.exe",
            "WHISPER.DLL",
            "ggml.dll",
            "ggml-base.dll",
            "ggml-cpu-haswell.dll",
            "ggml-cpu-x64.dll",
        ] {
            assert!(is_engine_file(kept), "{kept}");
        }
        for skipped in [
            "SDL2.dll",
            "llama.dll",
            "main.exe",
            "whisper-server.exe",
            "parakeet.dll",
            "ggml-cpu-readme.txt",
            "",
        ] {
            assert!(!is_engine_file(skipped), "{skipped}");
        }
    }

    #[test]
    fn exige_l_executable_et_toutes_les_bibliotheques() {
        let names = |list: &[&str]| {
            list.iter()
                .map(|name| (*name).to_owned())
                .collect::<Vec<_>>()
        };
        let complete = names(&[
            "whisper-cli.exe",
            "whisper.dll",
            "ggml.dll",
            "ggml-base.dll",
            "ggml-cpu-x64.dll",
        ]);
        assert!(has_required_files(&complete));
        assert!(!has_required_files(&names(&[
            "whisper-cli.exe",
            "whisper.dll",
            "ggml.dll",
            "ggml-base.dll"
        ])));
        assert!(!has_required_files(&names(&[
            "whisper.dll",
            "ggml.dll",
            "ggml-base.dll",
            "ggml-cpu-x64.dll"
        ])));
    }

    #[test]
    fn chemins_sous_la_racine() {
        let layout = Layout::new(PathBuf::from("racine"));
        assert_eq!(
            layout.cli(),
            Path::new("racine").join("bin").join("whisper-cli.exe")
        );
        assert_eq!(layout.model(), Path::new("racine").join("ggml-base.bin"));
        assert_eq!(
            layout.partial(&MODEL),
            Path::new("racine").join("ggml-base.bin.part")
        );
        assert_eq!(
            layout.partial(&ENGINE_ARCHIVE),
            Path::new("racine").join("whisper-bin-x64.zip.part")
        );
        assert_eq!(layout.staging_dir(), Path::new("racine").join("bin.tmp"));
        for path in [layout.marker(), layout.work_dir(), layout.download(&MODEL)] {
            assert!(path.starts_with("racine"));
        }
    }

    #[test]
    fn moteur_pret_seulement_avec_le_bon_temoin() {
        let root = temp_root("marker");
        let layout = Layout::new(root.clone());
        assert!(!layout.engine_ready());
        fs::create_dir_all(layout.bin_dir()).unwrap();
        fs::write(layout.cli(), b"exe").unwrap();
        assert!(!layout.engine_ready(), "sans témoin");
        fs::write(layout.marker(), "autre empreinte").unwrap();
        assert!(!layout.engine_ready(), "autre version");
        fs::write(layout.marker(), format!("{}\n", ENGINE_ARCHIVE.sha256)).unwrap();
        assert!(layout.engine_ready());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn modele_pret_seulement_a_la_bonne_taille() {
        let root = temp_root("model");
        let layout = Layout::new(root.clone());
        assert!(!layout.model_ready());
        fs::write(layout.model(), b"tronque").unwrap();
        assert!(!layout.model_ready());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn mesure_la_place_occupee() {
        let root = temp_root("usage");
        assert_eq!(disk_usage(&root.join("absent")).unwrap(), 0);
        fs::create_dir_all(root.join("a/b")).unwrap();
        fs::write(root.join("a/un.bin"), [0u8; 10]).unwrap();
        fs::write(root.join("a/b/deux.bin"), [0u8; 5]).unwrap();
        assert_eq!(disk_usage(&root).unwrap(), 15);
        fs::remove_dir_all(root).unwrap();
    }
}
