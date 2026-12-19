//! Transcription d'un enregistrement par `whisper-cli.exe`, lancé en processus enfant.
//!
//! Le WAV reçu de la webview est écrit dans `work/`, whisper y dépose sa transcription en
//! `.txt` (UTF-8), puis les deux fichiers sont supprimés. Les chemins passés à whisper sont
//! relatifs au dossier de la dictée : son `main` lit des arguments ANSI, qu'un dossier
//! utilisateur accentué (`C:\Users\Hélène\…`) suffirait à corrompre.

use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use super::assets::{Layout, MODEL};

/// Format attendu : celui que whisper lit sans conversion.
pub const SAMPLE_RATE: u32 = 16_000;
const BYTES_PER_SECOND: u64 = SAMPLE_RATE as u64 * 2;

/// Au-delà de dix minutes, la dictée n'est plus le bon outil (et la webview limite déjà
/// l'enregistrement en deçà).
pub const MAX_AUDIO: Duration = Duration::from_secs(10 * 60);

/// Langue de la dictée, choisie dans les réglages.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Language {
    French,
    /// Whisper détecte la langue sur les premières secondes.
    Auto,
}

impl Language {
    /// Seules ces deux valeurs sont admises : rien d'autre n'atteint la ligne de commande.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "fr" => Some(Self::French),
            "auto" => Some(Self::Auto),
            _ => None,
        }
    }

    pub fn code(self) -> &'static str {
        match self {
            Self::French => "fr",
            Self::Auto => "auto",
        }
    }
}

/// Durée d'un WAV PCM 16 kHz mono 16 bits ; tout autre contenu est refusé.
pub fn wav_duration(bytes: &[u8]) -> Result<Duration, String> {
    let invalid = |detail: &str| format!("Enregistrement illisible : {detail}.");
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(invalid("ce n’est pas un fichier WAV"));
    }
    let u16_at = |at: usize| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
    let u32_at =
        |at: usize| u32::from_le_bytes([bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]]);
    let mut format_ok = false;
    let mut offset = 12;
    while offset + 8 <= bytes.len() {
        let id = &bytes[offset..offset + 4];
        let size = u32_at(offset + 4) as usize;
        let body = offset + 8;
        if id == b"fmt " {
            if size < 16 || body + 16 > bytes.len() {
                return Err(invalid("en-tête de format tronqué"));
            }
            let (format, channels, rate, bits) = (
                u16_at(body),
                u16_at(body + 2),
                u32_at(body + 4),
                u16_at(body + 14),
            );
            if format != 1 || channels != 1 || rate != SAMPLE_RATE || bits != 16 {
                return Err(invalid("format inattendu (PCM 16 kHz mono 16 bits requis)"));
            }
            format_ok = true;
        } else if id == b"data" {
            if !format_ok {
                return Err(invalid("données avant l’en-tête de format"));
            }
            let available = bytes.len() - body;
            if size > available {
                return Err(invalid("données tronquées"));
            }
            if size == 0 {
                return Err("L’enregistrement est vide.".to_owned());
            }
            return Ok(Duration::from_millis(size as u64 * 1000 / BYTES_PER_SECOND));
        }
        // Les blocs sont alignés sur deux octets.
        offset = body.saturating_add(size).saturating_add(size & 1);
    }
    Err(invalid("aucune donnée audio"))
}

/// Fils de calcul pour whisper : tous les cœurs servent, mais au-delà de huit le gain est
/// nul pour le modèle « base » et l'ordinateur resterait inutilisable pendant la transcription.
pub fn thread_count(available: usize) -> usize {
    available.clamp(1, 8)
}

/// Délai maximal d'une transcription : une minute de marge, plus quatre fois la durée de
/// l'audio (un processeur modeste transcrit le modèle « base » bien plus vite que le temps réel).
pub fn timeout_for(audio: Duration) -> Duration {
    Duration::from_secs(60) + audio * 4
}

/// Arguments de `whisper-cli.exe`, relatifs au dossier de la dictée.
///  - `-nt -np` : texte seul, sans horodatage ni journal ;
///  - `-otxt -of` : transcription écrite en UTF-8 dans un fichier, sans dépendre de la page
///    de code de la console ;
///  - `-sns` : supprime les marqueurs « non verbaux » ([Musique]…) qu'il invente sur un silence.
pub fn command_args(
    wav: &Path,
    out_base: &Path,
    language: Language,
    threads: usize,
) -> Vec<OsString> {
    let mut args: Vec<OsString> = Vec::new();
    let mut push = |value: &str| args.push(value.into());
    push("-m");
    push(MODEL.file_name);
    push("-l");
    push(language.code());
    push("-t");
    push(&threads.to_string());
    for flag in ["-nt", "-np", "-sns", "-otxt"] {
        push(flag);
    }
    args.push("-f".into());
    args.push(wav.into());
    args.push("-of".into());
    args.push(out_base.into());
    args
}

/// Un segment entièrement entre crochets, parenthèses ou astérisques est une annotation de
/// whisper (« [Musique] », « (rires) »), pas une parole.
fn is_annotation(segment: &str) -> bool {
    let pairs = [('[', ']'), ('(', ')'), ('*', '*'), ('♪', '♪')];
    pairs.iter().any(|(open, close)| {
        segment.starts_with(*open) && segment.ends_with(*close) && segment.len() > 1
    })
}

/// Texte de whisper prêt à insérer : une seule ligne, sans annotations ni ponctuation
/// orpheline (« ... » sur un silence), sans les génériques de sous-titres qu'il a appris
/// des vidéos et ressort parfois sur un blanc.
pub fn clean_transcript(raw: &str) -> String {
    let kept: Vec<&str> = raw
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !is_annotation(line))
        .filter(|line| line.chars().any(char::is_alphanumeric))
        .filter(|line| !line.to_lowercase().starts_with("sous-titr"))
        .collect();
    kept.join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Dernière ligne utile de la sortie d'erreur : de préférence celle qui parle d'erreur.
pub fn error_summary(stderr: &str) -> Option<&str> {
    let lines = || {
        stderr
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
    };
    lines()
        .rfind(|line| line.to_lowercase().contains("error"))
        .or_else(|| lines().next_back())
}

/// Supprime les fichiers d'une transcription, quoi qu'il arrive.
struct TempFiles(Vec<PathBuf>);

impl Drop for TempFiles {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

fn spawn(command: &mut Command) -> std::io::Result<(std::process::Child, Option<impl Sized>)> {
    #[cfg(windows)]
    {
        // Dans un Job Object, comme le serveur : whisper meurt avec Lutin, même en cas de
        // plantage. `spawn` du job ajoute `CREATE_NO_WINDOW` (pas de console qui clignote).
        let job = crate::server::job::KillOnCloseJob::new()?;
        let child = job.spawn(command)?;
        Ok((child, Some(job)))
    }
    #[cfg(not(windows))]
    {
        Ok((command.spawn()?, None::<()>))
    }
}

/// Transcrit un WAV 16 kHz mono 16 bits. Le moteur et le modèle doivent être installés.
pub fn run(layout: &Layout, wav: &[u8], language: Language) -> Result<String, String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);

    let duration = wav_duration(wav)?;
    if duration > MAX_AUDIO {
        return Err("L’enregistrement dépasse dix minutes : dictez en plusieurs fois.".to_owned());
    }
    let work = layout.work_dir();
    fs::create_dir_all(&work)
        .map_err(|error| format!("Dossier de travail inaccessible : {error}."))?;
    let stem = format!(
        "dictee-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    );
    let wav_rel = Path::new("work").join(format!("{stem}.wav"));
    let out_rel = Path::new("work").join(&stem);
    let txt = work.join(format!("{stem}.txt"));
    let _cleanup = TempFiles(vec![layout.root().join(&wav_rel), txt.clone()]);
    fs::write(layout.root().join(&wav_rel), wav)
        .map_err(|error| format!("Écriture de l’enregistrement impossible : {error}."))?;

    let threads = thread_count(std::thread::available_parallelism().map_or(4, usize::from));
    let mut command = Command::new(layout.cli());
    command
        .args(command_args(&wav_rel, &out_rel, language, threads))
        .current_dir(layout.root())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    let (mut child, _job) =
        spawn(&mut command).map_err(|error| format!("Impossible de lancer whisper : {error}."))?;

    // La sortie d'erreur est lue à part : un tube plein bloquerait whisper.
    let stderr = child.stderr.take();
    let reader = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(mut pipe) = stderr {
            let mut bytes = Vec::new();
            let _ = pipe.read_to_end(&mut bytes);
            text = String::from_utf8_lossy(&bytes).into_owned();
        }
        text
    });

    let deadline = Instant::now() + timeout_for(duration);
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "La transcription n’a pas abouti en {} s : whisper a été arrêté.",
                    timeout_for(duration).as_secs()
                ));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(error) => return Err(format!("Suivi de whisper impossible : {error}.")),
        }
    };
    let stderr = reader.join().unwrap_or_default();
    if !status.success() {
        let code = status
            .code()
            .map_or_else(|| "inconnu".to_owned(), |code| code.to_string());
        let detail = error_summary(&stderr).unwrap_or("aucun détail");
        return Err(format!("Whisper a échoué (code {code}) : {detail}"));
    }
    let raw = fs::read(&txt).map_err(|error| format!("Transcription introuvable : {error}."))?;
    Ok(clean_transcript(&String::from_utf8_lossy(&raw)))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// WAV minimal : en-tête canonique de 44 octets puis `samples` échantillons nuls.
    fn wav(rate: u32, channels: u16, bits: u16, samples: usize) -> Vec<u8> {
        let data_len = samples * usize::from(channels) * usize::from(bits / 8);
        let mut out = Vec::new();
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&(36 + data_len as u32).to_le_bytes());
        out.extend_from_slice(b"WAVEfmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes());
        out.extend_from_slice(&channels.to_le_bytes());
        out.extend_from_slice(&rate.to_le_bytes());
        out.extend_from_slice(&(rate * u32::from(channels) * u32::from(bits / 8)).to_le_bytes());
        out.extend_from_slice(&(channels * bits / 8).to_le_bytes());
        out.extend_from_slice(&bits.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&(data_len as u32).to_le_bytes());
        out.resize(out.len() + data_len, 0);
        out
    }

    #[test]
    fn duree_d_un_wav_conforme() {
        assert_eq!(
            wav_duration(&wav(16_000, 1, 16, 16_000)).unwrap(),
            Duration::from_secs(1)
        );
        assert_eq!(
            wav_duration(&wav(16_000, 1, 16, 8_000)).unwrap(),
            Duration::from_millis(500)
        );
    }

    #[test]
    fn saute_les_blocs_inconnus() {
        let mut bytes = wav(16_000, 1, 16, 1600);
        // Bloc « LIST » de taille impaire inséré avant « data » : il est aligné sur deux octets.
        let list = [b"LIST".as_slice(), &3u32.to_le_bytes(), b"abc\0"].concat();
        bytes.splice(36..36, list);
        assert_eq!(wav_duration(&bytes).unwrap(), Duration::from_millis(100));
    }

    #[test]
    fn refuse_les_autres_formats() {
        for bytes in [
            wav(44_100, 1, 16, 100),
            wav(16_000, 2, 16, 100),
            wav(16_000, 1, 8, 100),
        ] {
            assert!(
                wav_duration(&bytes)
                    .unwrap_err()
                    .contains("format inattendu")
            );
        }
        assert!(wav_duration(b"ID3 mp3").is_err());
        assert!(wav_duration(b"").is_err());
        assert_eq!(
            wav_duration(&wav(16_000, 1, 16, 0)).unwrap_err(),
            "L’enregistrement est vide."
        );
        let mut truncated = wav(16_000, 1, 16, 100);
        truncated.truncate(60);
        assert!(wav_duration(&truncated).unwrap_err().contains("tronquées"));
    }

    #[test]
    fn langues_admises() {
        assert_eq!(Language::parse("fr"), Some(Language::French));
        assert_eq!(Language::parse("auto"), Some(Language::Auto));
        for refused in ["", "FR", "en", "fr; calc.exe", "-l"] {
            assert_eq!(Language::parse(refused), None, "{refused}");
        }
    }

    #[test]
    fn ligne_de_commande() {
        let args = command_args(
            Path::new("work/d.wav"),
            Path::new("work/d"),
            Language::French,
            6,
        );
        let args: Vec<String> = args
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect();
        let expected = [
            "-m",
            "ggml-base.bin",
            "-l",
            "fr",
            "-t",
            "6",
            "-nt",
            "-np",
            "-sns",
            "-otxt",
            "-f",
            "work/d.wav",
            "-of",
            "work/d",
        ];
        assert_eq!(args, expected);
        let auto = command_args(Path::new("a.wav"), Path::new("a"), Language::Auto, 1);
        assert!(
            auto.windows(2)
                .any(|pair| pair[0] == "-l" && pair[1] == "auto")
        );
    }

    #[test]
    fn aucun_chemin_absolu_dans_les_arguments() {
        for arg in command_args(
            Path::new("work/d.wav"),
            Path::new("work/d"),
            Language::Auto,
            4,
        ) {
            assert!(!Path::new(&arg).is_absolute());
        }
    }

    #[test]
    fn fils_de_calcul_bornes() {
        assert_eq!(thread_count(0), 1);
        assert_eq!(thread_count(4), 4);
        assert_eq!(thread_count(32), 8);
    }

    #[test]
    fn delai_proportionnel_a_la_duree() {
        assert_eq!(timeout_for(Duration::ZERO), Duration::from_secs(60));
        assert_eq!(
            timeout_for(Duration::from_secs(30)),
            Duration::from_secs(180)
        );
    }

    #[test]
    fn nettoie_la_sortie_de_whisper() {
        assert_eq!(
            clean_transcript(" Bonjour, je voudrais\n  une fonction.\n\n"),
            "Bonjour, je voudrais une fonction."
        );
        assert_eq!(
            clean_transcript("Les élèves ont étudié.\r\nOù est la clé ?\r\n"),
            "Les élèves ont étudié. Où est la clé ?"
        );
        assert_eq!(clean_transcript("[Musique]\n"), "");
        assert_eq!(clean_transcript("...\n"), "");
        assert_eq!(
            clean_transcript("(rires)\nAlors   on   y va.\n*applaudissements*\n♪ la la ♪"),
            "Alors on y va."
        );
        assert_eq!(
            clean_transcript("Sous-titres réalisés par la communauté d'Amara.org\n"),
            ""
        );
        assert_eq!(clean_transcript(""), "");
    }

    #[test]
    fn garde_les_parentheses_au_milieu_d_une_phrase() {
        assert_eq!(
            clean_transcript("Ajoute un test (unitaire) ici."),
            "Ajoute un test (unitaire) ici."
        );
    }

    #[test]
    fn resume_de_l_erreur() {
        let stderr = "whisper_init: loading\nerror: failed to open 'work/x.wav'\nusage: whisper-cli [options]\n";
        assert_eq!(
            error_summary(stderr),
            Some("error: failed to open 'work/x.wav'")
        );
        assert_eq!(error_summary("un\ndeux\n\n"), Some("deux"));
        assert_eq!(error_summary(""), None);
    }
}
