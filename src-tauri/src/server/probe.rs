//! Interroge un binaire candidat : `--version` dit s'il s'agit d'un CLI OpenCode utilisable.

use std::io::{self, Read};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use super::child::OwnedChild;
use super::launch::cli_command;
use super::version::{CliVersion, parse_version_output};

/// Un binaire sain répond en une fraction de seconde ; au-delà, on le tient pour bloqué.
const PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// `--version` tient en une ligne : inutile d'absorber le flot d'un programme bavard.
const MAX_OUTPUT_BYTES: u64 = 16 * 1024;

/// Pas d'attente : assez court pour qu'une fermeture de l'app soit vue sans délai sensible.
const CANCEL_POLL: Duration = Duration::from_millis(50);

const OUTPUT_EXCERPT_CHARS: usize = 120;

/// Lance `cli --version` et lit sa réponse. L'erreur est une raison lisible, destinée au
/// champ `detail` renvoyé au frontend. `cancel` passe à vrai quand l'app se ferme.
pub fn probe_version(cli: &Path, cancel: &AtomicBool) -> Result<CliVersion, String> {
    let mut command = cli_command(cli, &["--version"])?;
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = OwnedChild::spawn(&mut command)
        .map_err(|error| format!("lancement impossible ({error})"))?;

    let stdout = collect(child.take_stdout());
    let stderr = collect(child.take_stderr());
    let deadline = Instant::now() + PROBE_TIMEOUT;
    let stdout = receive(&stdout, deadline, cancel);
    let stderr = receive(&stderr, deadline, cancel);
    // Réponse reçue ou non, le candidat ne doit pas continuer à tourner derrière nous.
    if let Err(error) = child.kill() {
        eprintln!("[lutin] arrêt du candidat interrogé impossible : {error}");
    }

    let stdout = stdout?;
    // Certains programmes écrivent leur version sur la sortie d'erreur.
    let stderr = stderr.unwrap_or_default();
    parse_version_output(&stdout)
        .or_else(|| parse_version_output(&stderr))
        .ok_or_else(|| match excerpt(&stdout).or_else(|| excerpt(&stderr)) {
            Some(text) => format!("`--version` n'a pas donné de numéro de version (« {text} »)"),
            None => "`--version` n'a rien affiché".to_owned(),
        })
}

/// Lit `stream` jusqu'au bout sur un fil à part, pour pouvoir borner l'attente.
fn collect<R: Read + Send + 'static>(stream: Option<R>) -> Receiver<io::Result<String>> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = match stream {
            Some(stream) => stream
                .take(MAX_OUTPUT_BYTES)
                .read_to_end(&mut bytes)
                .map(|_| String::from_utf8_lossy(&bytes).into_owned()),
            None => Err(io::Error::other("sortie non redirigée")),
        };
        // Si plus personne n'écoute, c'est que le délai est dépassé : le résultat n'intéresse plus.
        let _ = sender.send(result);
    });
    receiver
}

fn receive(
    output: &Receiver<io::Result<String>>,
    deadline: Instant,
    cancel: &AtomicBool,
) -> Result<String, String> {
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err("interrogation interrompue : Lutin se ferme".to_owned());
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(format!(
                "aucune réponse à `--version` en {} s",
                PROBE_TIMEOUT.as_secs()
            ));
        }
        match output.recv_timeout(remaining.min(CANCEL_POLL)) {
            Ok(result) => {
                return result
                    .map_err(|error| format!("lecture de la sortie impossible ({error})"));
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                return Err("lecture de la sortie interrompue".to_owned());
            }
        }
    }
}

/// Première ligne non vide, raccourcie : de quoi reconnaître un programme qui n'est pas OpenCode.
fn excerpt(output: &str) -> Option<String> {
    let line = output
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())?;
    let mut text: String = line.chars().take(OUTPUT_EXCERPT_CHARS).collect();
    if line.chars().count() > OUTPUT_EXCERPT_CHARS {
        text.push('…');
    }
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excerpt_keeps_the_first_meaningful_line() {
        assert_eq!(
            excerpt("\n  \nusage: outil [options]\nautre ligne").as_deref(),
            Some("usage: outil [options]")
        );
        assert_eq!(excerpt(" \n\t\n"), None);
    }

    #[test]
    fn excerpt_shortens_long_lines() {
        let text = excerpt(&"é".repeat(500)).unwrap();
        assert_eq!(text.chars().count(), OUTPUT_EXCERPT_CHARS + 1);
        assert!(text.ends_with('…'));
    }

    #[test]
    fn reports_a_binary_that_does_not_exist() {
        let missing = std::env::temp_dir()
            .join("lutin-test-absent")
            .join("opencode-cli.exe");
        let reason = probe_version(&missing, &AtomicBool::new(false)).unwrap_err();
        assert!(reason.starts_with("lancement impossible"), "{reason}");
    }

    #[test]
    fn gives_up_at_once_when_the_app_is_closing() {
        let (_sender, receiver) = mpsc::channel();
        let reason = receive(
            &receiver,
            Instant::now() + PROBE_TIMEOUT,
            &AtomicBool::new(true),
        )
        .unwrap_err();
        assert!(reason.contains("Lutin se ferme"), "{reason}");
    }

    #[test]
    fn gives_up_when_the_deadline_has_passed() {
        let (_sender, receiver) = mpsc::channel();
        let reason = receive(&receiver, Instant::now(), &AtomicBool::new(false)).unwrap_err();
        assert!(reason.contains("aucune réponse"), "{reason}");
    }
}
