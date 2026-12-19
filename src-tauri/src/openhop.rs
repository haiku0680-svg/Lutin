//! openhop intégré : WARP en mode proxy local (port 40000), rotation d'adresse par
//! recréation de l'enregistrement WARP — le même mécanisme que l'outil openhop externe.
//! Lutin ne fait que piloter `warp-cli` ; le serveur OpenCode est routé par variables
//! d'environnement au lancement (voir `server::process`), jamais par le frontend.

use std::path::PathBuf;
use std::process::{Command, Output};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Serialize;

/// Port du proxy local de WARP (celui qu'openhop utilise aussi).
pub const WARP_PROXY_PORT: u16 = 40_000;

/// Le serveur OpenCode doit-il sortir par le proxy WARP au prochain lancement ?
/// Ponytail : mémoire vive seulement — le frontend resynchronise depuis ses préférences
/// à chaque démarrage, avant de lancer le serveur.
static ENABLED: AtomicBool = AtomicBool::new(false);

pub fn proxy_enabled() -> bool {
    ENABLED.load(Ordering::SeqCst)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenhopStatus {
    /// `warp-cli` a été trouvé sur cette machine.
    pub found: bool,
    /// WARP est connecté (tunnel ou proxy, selon `mode`).
    pub connected: bool,
    /// Mode WARP lu dans ses réglages (« Warp », « Proxy »…), si connu.
    pub mode: Option<String>,
    /// Le serveur OpenCode sortira par le proxy au prochain lancement.
    pub enabled: bool,
    pub proxy_port: u16,
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenhopError {
    pub kind: &'static str,
    pub message: String,
    pub detail: Option<String>,
}

impl OpenhopError {
    fn not_found() -> Self {
        Self {
            kind: "warp-not-found",
            message: "Cloudflare WARP est introuvable sur cette machine.".to_owned(),
            detail: Some(
                "Installez l'application gratuite « 1.1.1.1 » de Cloudflare, puis rouvrez ce réglage."
                    .to_owned(),
            ),
        }
    }

    fn failed(detail: String) -> Self {
        Self {
            kind: "warp-failed",
            message: "La rotation d'adresse WARP a échoué.".to_owned(),
            detail: Some(detail),
        }
    }
}

/// Cherche `warp-cli` : PATH d'abord, puis les emplacements d'installation habituels.
fn locate_warp() -> Option<PathBuf> {
    let exe = if cfg!(windows) {
        "warp-cli.exe"
    } else {
        "warp-cli"
    };
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let candidate = dir.join(exe);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    #[cfg(windows)]
    {
        let mut candidates: Vec<PathBuf> = Vec::new();
        for variable in ["ProgramFiles", "ProgramFiles(x86)"] {
            if let Some(root) = std::env::var_os(variable) {
                candidates.push(
                    PathBuf::from(root)
                        .join("Cloudflare")
                        .join("Cloudflare WARP")
                        .join(exe),
                );
            }
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local)
                    .join("Cloudflare")
                    .join("Cloudflare WARP")
                    .join(exe),
            );
        }
        if let Some(candidate) = candidates.into_iter().find(|path| path.is_file()) {
            return Some(candidate);
        }
    }

    #[cfg(unix)]
    for candidate in [
        "/usr/bin/warp-cli",
        "/usr/local/bin/warp-cli",
        "/bin/warp-cli",
    ] {
        let path = PathBuf::from(candidate);
        if path.is_file() {
            return Some(path);
        }
    }

    None
}

/// `warp-cli --accept-tos …`, avec repli sans l'option au cas où une vieille version
/// la refuserait (openhop sonde de la même façon).
fn run_warp(warp: &PathBuf, args: &[&str]) -> Result<Output, OpenhopError> {
    let try_with_tos = Command::new(warp)
        .arg("--accept-tos")
        .args(args)
        .output()
        .map_err(|error| OpenhopError::failed(format!("{warp:?} illisible : {error}")))?;
    if try_with_tos.status.success() {
        return Ok(try_with_tos);
    }
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&try_with_tos.stdout),
        String::from_utf8_lossy(&try_with_tos.stderr)
    )
    .to_lowercase();
    if combined.contains("unexpected")
        || combined.contains("unrecognized")
        || combined.contains("accept-tos")
    {
        return Command::new(warp)
            .args(args)
            .output()
            .map_err(|error| OpenhopError::failed(format!("{warp:?} illisible : {error}")));
    }
    Ok(try_with_tos)
}

fn run_ok(warp: &PathBuf, args: &[&str]) -> Result<Output, OpenhopError> {
    let output = run_warp(warp, args)?;
    if output.status.success() {
        Ok(output)
    } else {
        Err(OpenhopError::failed(format!(
            "warp-cli {} : {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        )))
    }
}

/// « Status update: Connected » (forme actuelle) ou « Status: Connected » (ancienne).
fn parse_connected(text: &str) -> bool {
    for line in text.lines() {
        let lower = line.to_lowercase();
        for marker in ["status update:", "status:"] {
            if let Some(index) = lower.find(marker) {
                return lower[index + marker.len()..].trim() == "connected";
            }
        }
    }
    text.lines()
        .any(|line| line.trim().eq_ignore_ascii_case("Connected"))
}

/// « (default)⇥Mode: Warp » dans la sortie de `warp-cli settings`.
fn parse_mode(text: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let (_, value) = line.split_once("Mode:")?;
        let value = value.trim();
        (!value.is_empty()).then(|| value.to_owned())
    })
}

fn warp_state(warp: &PathBuf) -> Result<(bool, Option<String>), OpenhopError> {
    let status = run_ok(warp, &["status"])?;
    let mode = run_warp(warp, &["settings"])
        .ok()
        .and_then(|output| parse_mode(&String::from_utf8_lossy(&output.stdout)));
    Ok((
        parse_connected(&String::from_utf8_lossy(&status.stdout)),
        mode,
    ))
}

fn status_now() -> Result<OpenhopStatus, OpenhopError> {
    let enabled = proxy_enabled();
    match locate_warp() {
        None => Ok(OpenhopStatus {
            found: false,
            connected: false,
            mode: None,
            enabled,
            proxy_port: WARP_PROXY_PORT,
        }),
        Some(warp) => {
            let (connected, mode) = warp_state(&warp)?;
            Ok(OpenhopStatus {
                found: true,
                connected,
                mode,
                enabled,
                proxy_port: WARP_PROXY_PORT,
            })
        }
    }
}

fn wait_connected(warp: &PathBuf, timeout: Duration) -> Result<(), OpenhopError> {
    let deadline = Instant::now() + timeout;
    let mut last: String;
    loop {
        match run_warp(warp, &["status"]) {
            Ok(output) => {
                last = String::from_utf8_lossy(&output.stdout).trim().to_owned();
                if parse_connected(&last) {
                    return Ok(());
                }
            }
            Err(error) => return Err(error),
        }
        if Instant::now() >= deadline {
            return Err(OpenhopError::failed(format!(
                "WARP ne s'est pas reconnecté à temps. Dernier état : {last}"
            )));
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// Bascule WARP en proxy local sur le port d'openhop et connecte si besoin.
/// Changer de mode déconnecte le tunnel : on reconnecte dans la foulée.
fn ensure_proxy(warp: &PathBuf) -> Result<(), OpenhopError> {
    let (connected, mode) = warp_state(warp)?;
    let mut changed = false;
    if !mode
        .as_deref()
        .is_some_and(|value| value.eq_ignore_ascii_case("Proxy"))
    {
        run_ok(warp, &["mode", "proxy"])?;
        run_ok(warp, &["proxy", "port", &WARP_PROXY_PORT.to_string()])?;
        changed = true;
    }
    if !connected || changed {
        run_ok(warp, &["connect"])?;
        wait_connected(warp, Duration::from_secs(25))?;
    }
    Ok(())
}

/// Une rotation : nouvel enregistrement WARP, donc nouvelle adresse de sortie.
fn hop(warp: &PathBuf) -> Result<(), OpenhopError> {
    let _ = run_warp(warp, &["disconnect"]);
    let _ = run_warp(warp, &["registration", "delete"]);

    let mut registered = false;
    for _ in 0..3 {
        if run_warp(warp, &["registration", "new"]).is_ok_and(|output| output.status.success()) {
            registered = true;
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    if !registered {
        return Err(OpenhopError::failed(
            "WARP a refusé le nouvel enregistrement (réessaie dans quelques secondes).".to_owned(),
        ));
    }

    run_ok(warp, &["mode", "proxy"])?;
    run_ok(warp, &["proxy", "port", &WARP_PROXY_PORT.to_string()])?;
    run_ok(warp, &["connect"])?;
    wait_connected(warp, Duration::from_secs(30))
}

fn joined(
    handle: tauri::async_runtime::JoinHandle<Result<OpenhopStatus, OpenhopError>>,
) -> impl Future<Output = Result<OpenhopStatus, OpenhopError>> {
    async move {
        match handle.await {
            Ok(result) => result,
            Err(error) => Err(OpenhopError::failed(format!(
                "La rotation a été interrompue : {error}"
            ))),
        }
    }
}

#[tauri::command]
pub async fn openhop_status() -> Result<OpenhopStatus, OpenhopError> {
    joined(tauri::async_runtime::spawn_blocking(status_now)).await
}

/// Active (et prépare WARP) ou coupe le routage du serveur OpenCode par le proxy.
/// L'effet sur le serveur déjà lancé attend son redémarrage, que le frontend enchaîne.
#[tauri::command]
pub async fn openhop_set_enabled(enabled: bool) -> Result<OpenhopStatus, OpenhopError> {
    joined(tauri::async_runtime::spawn_blocking(move || {
        ENABLED.store(enabled, Ordering::SeqCst);
        match locate_warp() {
            // Couper doit toujours réussir, même sans WARP sur la machine.
            None if !enabled => status_now(),
            None => {
                ENABLED.store(false, Ordering::SeqCst);
                Err(OpenhopError::not_found())
            }
            Some(warp) => {
                if enabled {
                    ensure_proxy(&warp)?;
                }
                status_now()
            }
        }
    }))
    .await
}

/// Change d'adresse dès maintenant, et arme le proxy pour le prochain lancement du serveur.
#[tauri::command]
pub async fn openhop_hop() -> Result<OpenhopStatus, OpenhopError> {
    joined(tauri::async_runtime::spawn_blocking(
        || -> Result<OpenhopStatus, OpenhopError> {
            let warp = locate_warp().ok_or_else(OpenhopError::not_found)?;
            hop(&warp)?;
            ENABLED.store(true, Ordering::SeqCst);
            status_now()
        },
    ))
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connected_reads_the_current_and_legacy_status_lines() {
        assert!(parse_connected(
            "Status update: Connected\nNetwork: healthy"
        ));
        assert!(parse_connected("Status: Connected"));
        assert!(!parse_connected(
            "Status update: Disconnected\nNetwork: healthy"
        ));
        assert!(!parse_connected("Status update: Connecting"));
        assert!(!parse_connected(""));
    }

    #[test]
    fn mode_reads_the_settings_line() {
        assert_eq!(
            parse_mode("(default)\tMode: Warp\n(default)\tAlways On: true"),
            Some("Warp".to_owned())
        );
        assert_eq!(
            parse_mode("(override)\tMode: Proxy"),
            Some("Proxy".to_owned())
        );
        assert_eq!(parse_mode("rien à lire"), None);
    }
}
