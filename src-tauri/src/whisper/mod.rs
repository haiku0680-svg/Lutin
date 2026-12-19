//! Dictée locale avec whisper.cpp. La saisie vocale de Windows (Windows + H) ne fonctionne
//! pas partout et la reconnaissance vocale du navigateur échoue dans WebView2 (elle dépend
//! d'un service en ligne réservé à Chrome et Edge) : Lutin transcrit donc lui-même, hors
//! ligne. La webview enregistre le micro et envoie un WAV 16 kHz mono ; Rust lance
//! `whisper-cli.exe` dessus et renvoie le texte.
//!
//! Le moteur (~9 Mo) et le modèle (~148 Mo) ne sont pas livrés avec Lutin : ils sont
//! téléchargés au premier usage dans `app_local_data_dir()/whisper`, vérifiés par leur
//! empreinte SHA-256, et peuvent être supprimés depuis les réglages.

mod assets;
mod download;
mod transcribe;

use std::fs;
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, State};

use assets::{ENGINE_ARCHIVE, ENGINE_VERSION, Layout, MODEL};
use download::DownloadError;
use transcribe::Language;

/// Progression du téléchargement, pour la webview.
const PROGRESS_EVENT: &str = "lutin://whisper-progress";

/// Écart minimal entre deux événements de progression : assez pour une barre fluide, sans
/// inonder la webview de milliers de messages.
const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);

/// En-tête qui porte la langue de la dictée : le corps de la requête est le WAV brut.
const LANGUAGE_HEADER: &str = "lutin-language";

/// Un téléchargement et une transcription au plus à la fois.
#[derive(Default)]
pub struct WhisperState {
    /// Drapeau d'annulation du téléchargement en cours, s'il y en a un.
    download: Mutex<Option<Arc<AtomicBool>>>,
    transcribing: Mutex<()>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Erreur renvoyée à la webview (`BackendError` côté TypeScript).
#[derive(Debug, Serialize)]
pub struct WhisperError {
    kind: &'static str,
    message: String,
}

impl WhisperError {
    fn new(kind: &'static str, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    fn failed(message: impl Into<String>) -> Self {
        Self::new("unknown", message)
    }

    fn busy(message: &str) -> Self {
        Self::new("busy", message)
    }
}

impl From<DownloadError> for WhisperError {
    fn from(error: DownloadError) -> Self {
        match error {
            DownloadError::Cancelled => Self::new("cancelled", error.message()),
            other => Self::failed(other.message()),
        }
    }
}

/// État du moteur, pour les réglages et le bouton micro.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    /// Moteur et modèle en place : la dictée peut servir.
    ready: bool,
    engine_installed: bool,
    model_installed: bool,
    downloading: bool,
    /// Octets à télécharger pour compléter l'installation.
    download_size: u64,
    /// Place occupée par le dossier de la dictée.
    disk_usage: u64,
    version: &'static str,
    model: &'static str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    /// `engine` (archive de whisper.cpp), `install` (extraction) ou `model`.
    step: &'static str,
    received: u64,
    total: u64,
}

fn layout(app: &AppHandle) -> Result<Layout, WhisperError> {
    app.path()
        .app_local_data_dir()
        .map(|dir| Layout::new(dir.join("whisper")))
        .map_err(|error| {
            WhisperError::failed(format!(
                "Dossier de données de Lutin introuvable : {error}."
            ))
        })
}

fn status(layout: &Layout, state: &WhisperState) -> EngineStatus {
    let engine_installed = layout.engine_ready();
    let model_installed = layout.model_ready();
    let missing = |installed: bool, size: u64| if installed { 0 } else { size };
    EngineStatus {
        ready: engine_installed && model_installed,
        engine_installed,
        model_installed,
        downloading: lock(&state.download).is_some(),
        download_size: missing(engine_installed, ENGINE_ARCHIVE.size)
            + missing(model_installed, MODEL.size),
        disk_usage: assets::disk_usage(layout.root()).unwrap_or(0),
        version: ENGINE_VERSION,
        model: MODEL.file_name,
    }
}

/// Transmet la progression en limitant la cadence.
struct Reporter<'a> {
    emit: &'a mut dyn FnMut(Progress),
    total: u64,
    last: Option<Instant>,
}

impl Reporter<'_> {
    fn report(&mut self, step: &'static str, received: u64, force: bool) {
        let due = self
            .last
            .is_none_or(|last| last.elapsed() >= PROGRESS_INTERVAL);
        if !(force || due || received >= self.total) {
            return;
        }
        self.last = Some(Instant::now());
        (self.emit)(Progress {
            step,
            received,
            total: self.total,
        });
    }
}

/// Libère la place du téléchargement en cours, même si l'installation panique.
struct DownloadSlot<'a>(&'a WhisperState);

impl Drop for DownloadSlot<'_> {
    fn drop(&mut self) {
        *lock(&self.0.download) = None;
    }
}

/// Télécharge et installe ce qui manque. Une archive déjà vérifiée lors d'une tentative
/// précédente (extraction ratée) est réutilisée plutôt que téléchargée de nouveau.
fn install(
    layout: &Layout,
    cancel: &AtomicBool,
    emit: &mut dyn FnMut(Progress),
) -> Result<(), DownloadError> {
    fs::create_dir_all(layout.root())?;
    let need_engine = !layout.engine_ready();
    let need_model = !layout.model_ready();
    let engine_bytes = if need_engine { ENGINE_ARCHIVE.size } else { 0 };
    let total = engine_bytes + if need_model { MODEL.size } else { 0 };
    let mut reporter = Reporter {
        emit,
        total,
        last: None,
    };
    let agent = download::agent();

    if need_engine {
        let archive = layout.download(&ENGINE_ARCHIVE);
        let reusable = archive.is_file()
            && download::sha256_file(&archive).is_ok_and(|digest| digest == ENGINE_ARCHIVE.sha256);
        if !reusable {
            let partial = layout.partial(&ENGINE_ARCHIVE);
            download::fetch(
                &agent,
                &ENGINE_ARCHIVE,
                &partial,
                &archive,
                cancel,
                &mut |received| {
                    reporter.report("engine", received, false);
                },
            )?;
        }
        reporter.report("install", engine_bytes, true);
        download::install_engine(layout, &archive)?;
    }
    if need_model {
        download::fetch(
            &agent,
            &MODEL,
            &layout.partial(&MODEL),
            &layout.model(),
            cancel,
            &mut |received| {
                reporter.report("model", engine_bytes + received, false);
            },
        )?;
    }
    Ok(())
}

fn joined<T>(result: Result<Result<T, WhisperError>, tauri::Error>) -> Result<T, WhisperError> {
    result.map_err(|error| WhisperError::failed(format!("Tâche interrompue : {error}.")))?
}

/// État du moteur de dictée.
#[tauri::command]
pub fn whisper_status(
    app: AppHandle,
    state: State<'_, WhisperState>,
) -> Result<EngineStatus, WhisperError> {
    Ok(status(&layout(&app)?, &state))
}

/// Télécharge et installe le moteur et le modèle s'ils manquent. La progression arrive par
/// l'événement `lutin://whisper-progress` ; l'annulation renvoie une erreur `cancelled`.
#[tauri::command]
pub async fn whisper_download(app: AppHandle) -> Result<EngineStatus, WhisperError> {
    joined(
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<WhisperState>();
            let layout = layout(&app)?;
            let cancel = Arc::new(AtomicBool::new(false));
            {
                let mut slot = lock(&state.download);
                if slot.is_some() {
                    return Err(WhisperError::busy(
                        "Un téléchargement du moteur de dictée est déjà en cours.",
                    ));
                }
                *slot = Some(Arc::clone(&cancel));
            }
            let slot = DownloadSlot(&state);
            install(&layout, &cancel, &mut |progress| {
                if let Err(error) = app.emit(PROGRESS_EVENT, progress) {
                    eprintln!("[lutin] progression de la dictée non transmise : {error}");
                }
            })?;
            drop(slot);
            Ok(status(&layout, &state))
        })
        .await,
    )
}

/// Demande l'arrêt du téléchargement en cours. Vrai s'il y en avait un.
#[tauri::command]
pub fn whisper_cancel_download(state: State<'_, WhisperState>) -> bool {
    lock(&state.download).as_ref().is_some_and(|cancel| {
        cancel.store(true, Ordering::Relaxed);
        true
    })
}

/// Supprime le moteur, le modèle et les téléchargements interrompus.
#[tauri::command]
pub async fn whisper_remove(app: AppHandle) -> Result<EngineStatus, WhisperError> {
    joined(
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<WhisperState>();
            let layout = layout(&app)?;
            // Les deux verrous restent tenus pendant la suppression : rien ne peut démarrer.
            let download = lock(&state.download);
            if download.is_some() {
                return Err(WhisperError::busy(
                    "Annulez d’abord le téléchargement en cours.",
                ));
            }
            let Ok(_transcribing) = state.transcribing.try_lock() else {
                return Err(WhisperError::busy(
                    "Une transcription est en cours : réessayez dans un instant.",
                ));
            };
            match fs::remove_dir_all(layout.root()) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => {
                    return Err(WhisperError::failed(format!(
                        "Suppression incomplète du moteur de dictée : {error}."
                    )));
                }
                _ => {}
            }
            drop(download);
            Ok(status(&layout, &state))
        })
        .await,
    )
}

/// Octets du WAV. Ils arrivent bruts par le protocole IPC ; si Tauri a dû se rabattre sur
/// `postMessage`, ils arrivent en tableau JSON de nombres.
fn request_bytes(body: &InvokeBody) -> Option<Vec<u8>> {
    match body {
        InvokeBody::Raw(bytes) => Some(bytes.clone()),
        InvokeBody::Json(value) => value
            .as_array()?
            .iter()
            .map(|item| item.as_u64().and_then(|byte| u8::try_from(byte).ok()))
            .collect(),
    }
}

/// Transcrit un enregistrement. Le corps de la requête est le WAV brut (16 kHz, mono,
/// 16 bits) ; l'en-tête `lutin-language` vaut `fr` ou `auto`.
#[tauri::command]
pub async fn whisper_transcribe(
    app: AppHandle,
    request: Request<'_>,
) -> Result<String, WhisperError> {
    let wav = request_bytes(request.body())
        .ok_or_else(|| WhisperError::failed("Enregistrement manquant."))?;
    let language = request
        .headers()
        .get(LANGUAGE_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(Language::parse)
        .ok_or_else(|| WhisperError::failed("Langue de dictée inconnue."))?;
    joined(
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<WhisperState>();
            let layout = layout(&app)?;
            let Ok(_busy) = state.transcribing.try_lock() else {
                return Err(WhisperError::busy("Une transcription est déjà en cours."));
            };
            if !(layout.engine_ready() && layout.model_ready()) {
                return Err(WhisperError::new(
                    "engine-missing",
                    "Le moteur de dictée n’est pas installé : téléchargez-le depuis Réglages › Voix.",
                ));
            }
            transcribe::run(&layout, &wav, language).map_err(WhisperError::failed)
        })
        .await,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn forme_json_promise_au_frontend() {
        let status = EngineStatus {
            ready: false,
            engine_installed: true,
            model_installed: false,
            downloading: false,
            download_size: MODEL.size,
            disk_usage: 12,
            version: ENGINE_VERSION,
            model: MODEL.file_name,
        };
        let json = serde_json::to_value(&status).unwrap();
        for key in [
            "ready",
            "engineInstalled",
            "modelInstalled",
            "downloading",
            "downloadSize",
            "diskUsage",
            "version",
            "model",
        ] {
            assert!(json.get(key).is_some(), "{key}");
        }
        let error = serde_json::to_value(WhisperError::from(DownloadError::Cancelled)).unwrap();
        assert_eq!(error["kind"], "cancelled");
        assert!(error["message"].as_str().unwrap().contains("annulé"));
        let progress = serde_json::to_value(Progress {
            step: "model",
            received: 1,
            total: 2,
        })
        .unwrap();
        assert_eq!(
            progress,
            serde_json::json!({ "step": "model", "received": 1, "total": 2 })
        );
    }

    #[test]
    fn lit_le_wav_brut_ou_en_tableau_json() {
        assert_eq!(
            request_bytes(&InvokeBody::Raw(vec![1, 2, 255])),
            Some(vec![1, 2, 255])
        );
        assert_eq!(
            request_bytes(&InvokeBody::Json(serde_json::json!([1, 2, 255]))),
            Some(vec![1, 2, 255])
        );
        for refused in [
            serde_json::json!([1, 256]),
            serde_json::json!([-1]),
            serde_json::json!({ "wav": [] }),
            serde_json::json!(null),
        ] {
            assert_eq!(
                request_bytes(&InvokeBody::Json(refused.clone())),
                None,
                "{refused}"
            );
        }
    }

    #[test]
    fn statut_d_un_dossier_vide() {
        let root =
            std::env::temp_dir().join(format!("lutin-whisper-status-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let state = WhisperState::default();
        let status = status(&Layout::new(root), &state);
        assert!(!status.ready && !status.downloading);
        assert_eq!(status.download_size, ENGINE_ARCHIVE.size + MODEL.size);
        assert_eq!(status.disk_usage, 0);
    }

    /// Bout en bout, sur le réseau : téléchargement interrompu puis repris, installation,
    /// transcription d'un vrai WAV. Ignoré par défaut (157 Mo). Lancement :
    /// `LUTIN_WHISPER_E2E_DIR=<dossier vide> LUTIN_WHISPER_E2E_WAV=<wav 16 kHz>
    ///  cargo test bout_en_bout -- --ignored --nocapture`
    #[test]
    #[ignore = "télécharge le moteur et le modèle (157 Mo)"]
    fn bout_en_bout_telechargement_et_transcription() {
        let root = std::env::var_os("LUTIN_WHISPER_E2E_DIR").expect("LUTIN_WHISPER_E2E_DIR");
        let wav =
            fs::read(std::env::var_os("LUTIN_WHISPER_E2E_WAV").expect("LUTIN_WHISPER_E2E_WAV"))
                .unwrap();
        let layout = Layout::new(std::path::PathBuf::from(root));

        // 1. Annulation au milieu du modèle : le moteur est installé, le modèle reste en `.part`.
        //    (Sautée si un essai précédent a déjà laissé un `.part`.)
        if !layout.partial(&MODEL).exists() {
            let cancel = AtomicBool::new(false);
            let started = Instant::now();
            let result = install(&layout, &cancel, &mut |progress| {
                if progress.step == "model" && progress.received > ENGINE_ARCHIVE.size + 20_000_000
                {
                    cancel.store(true, Ordering::Relaxed);
                }
            });
            assert!(
                matches!(result, Err(DownloadError::Cancelled)),
                "{result:?}"
            );
            println!("annulé après {:?}", started.elapsed());
        }
        assert!(layout.engine_ready() && !layout.model_ready());
        let kept = fs::metadata(layout.partial(&MODEL)).unwrap().len();
        assert!(kept > 20_000_000, "{kept}");
        println!("{kept} octets du modèle gardés pour la reprise");

        // 2. Reprise : aucune progression ne repart de zéro, et l'empreinte est vérifiée. Une
        //    coupure réseau en route est retentée, comme le ferait l'utilisateur.
        let started = Instant::now();
        let mut attempt = 0;
        loop {
            attempt += 1;
            let before = fs::metadata(layout.partial(&MODEL)).map_or(0, |meta| meta.len());
            let mut seen = Vec::new();
            let result = install(&layout, &AtomicBool::new(false), &mut |progress| {
                seen.push(progress.received)
            });
            assert!(
                seen.first().is_some_and(|first| *first >= before),
                "{:?} < {before}",
                seen.first()
            );
            match result {
                Ok(()) => {
                    assert_eq!(seen.last(), Some(&MODEL.size));
                    break;
                }
                Err(DownloadError::Network(detail)) if attempt < 3 => {
                    println!("essai {attempt} coupé : {detail}")
                }
                Err(other) => panic!("{other:?}"),
            }
        }
        assert!(layout.engine_ready() && layout.model_ready());
        assert!(!layout.partial(&MODEL).exists() && !layout.download(&ENGINE_ARCHIVE).exists());
        println!("repris et vérifié en {:?}", started.elapsed());

        // 3. Transcription.
        let started = Instant::now();
        let text = transcribe::run(&layout, &wav, Language::French).unwrap();
        println!("transcription en {:?} : « {text} »", started.elapsed());
        assert!(
            text.to_lowercase().contains("fonction de recherche"),
            "{text}"
        );
        assert_eq!(
            fs::read_dir(layout.work_dir()).unwrap().count(),
            0,
            "fichiers temporaires nettoyés"
        );
    }
}
