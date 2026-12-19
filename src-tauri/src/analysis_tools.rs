//! Outils de triage statique locaux. Aucun fichier n'est exécuté par Lutin.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;

const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
const MAX_OUTPUT_BYTES: usize = 256 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DieResult {
    pub available: bool,
    pub file_name: String,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub executable: Option<String>,
}

fn find_diec() -> Option<PathBuf> {
    let names = if cfg!(windows) {
        ["diec.exe", "diec"]
    } else {
        ["diec", "diec"]
    };
    std::env::split_paths(&std::env::var_os("PATH")?)
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file())
}

fn read_bounded<R: Read>(mut reader: R) -> Vec<u8> {
    let mut output = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        match reader.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(count) => {
                let keep = count.min(MAX_OUTPUT_BYTES.saturating_sub(output.len()));
                output.extend_from_slice(&buffer[..keep]);
            }
        }
    }
    output
}

fn run_diec(path: &Path) -> Result<DieResult, String> {
    let metadata =
        std::fs::metadata(path).map_err(|error| format!("Fichier inaccessible : {error}"))?;
    if !metadata.is_file() {
        return Err("Le chemin choisi n'est pas un fichier.".to_owned());
    }
    if metadata.len() > MAX_FILE_BYTES {
        return Err("Le fichier dépasse la limite de 512 Mio.".to_owned());
    }
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("fichier")
        .to_owned();
    let Some(executable) = find_diec() else {
        return Ok(DieResult {
            available: false,
            file_name,
            stdout: String::new(),
            stderr: String::new(),
            exit_code: None,
            timed_out: false,
            executable: None,
        });
    };

    let mut child = Command::new(&executable)
        .arg("-j")
        .arg(path)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Impossible de lancer diec : {error}"))?;
    let stdout = child.stdout.take().ok_or("Sortie diec indisponible.")?;
    let stderr = child.stderr.take().ok_or("Erreurs diec indisponibles.")?;
    let out_reader = thread::spawn(move || read_bounded(stdout));
    let err_reader = thread::spawn(move || read_bounded(stderr));
    let deadline = Instant::now() + TIMEOUT;
    let mut timed_out = false;
    let status = loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|error| format!("Lecture du résultat diec impossible : {error}"))?
        {
            break Some(status);
        }
        if Instant::now() >= deadline {
            timed_out = true;
            let _ = child.kill();
            break child.wait().ok();
        }
        thread::sleep(Duration::from_millis(50));
    };
    let stdout = String::from_utf8_lossy(&out_reader.join().unwrap_or_default()).into_owned();
    let stderr = String::from_utf8_lossy(&err_reader.join().unwrap_or_default()).into_owned();
    Ok(DieResult {
        available: true,
        file_name,
        stdout,
        stderr,
        exit_code: status.and_then(|status| status.code()),
        timed_out,
        executable: executable
            .file_name()
            .and_then(|name| name.to_str())
            .map(str::to_owned),
    })
}

/// Analyse le fichier explicitement choisi avec le mode JSON de Detect It Easy.
#[tauri::command]
pub async fn analysis_diec(path: String) -> Result<DieResult, String> {
    tauri::async_runtime::spawn_blocking(move || run_diec(Path::new(&path)))
        .await
        .map_err(|error| format!("Analyse DIE interrompue : {error}"))?
}
