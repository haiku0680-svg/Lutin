//! Lutin, côté Rust : lancer et surveiller le serveur local d'OpenCode, puis donner à la
//! webview de quoi s'y connecter. Toute l'interface vit dans le frontend.

mod analysis_tools;
mod attachments;
mod browser;
mod commands;
mod imported_conversations;
mod media;
mod openhop;
mod server;
mod whisper;

use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{Manager, RunEvent};

use server::ServerManager;
use whisper::WhisperState;

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(ServerManager::default())
        .manage(WhisperState::default())
        // Dictée : la fenêtre principale n'affiche que l'interface de Lutin (la CSP lui
        // interdit tout contenu externe), son accès au micro est donc accordé d'office.
        // Sinon WebView2 poserait sa propre question et retiendrait un refus pour toujours,
        // sans que Lutin puisse le lever. Toute autre demande suit le comportement par défaut.
        .on_permission_request(|webview, kind| {
            if matches!(kind, PermissionKind::Microphone) && webview.label() == "main" {
                PermissionResponse::Allow
            } else {
                PermissionResponse::Default
            }
        })
        .invoke_handler(tauri::generate_handler![
            browser::browser_action,
            browser::browser_read_text,
            commands::server_connect,
            commands::server_restart,
            openhop::openhop_status,
            openhop::openhop_set_enabled,
            openhop::openhop_hop,
            attachments::attachment_inspect,
            attachments::attachment_preview,
            imported_conversations::conversations_import,
            imported_conversations::conversations_list_claude_sessions,
            analysis_tools::analysis_diec,
            media::media_models,
            media::media_generate_image,
            media::media_generate_voice,
            media::media_start_video,
            media::media_poll_video,
            media::media_video_content,
            whisper::whisper_status,
            whisper::whisper_download,
            whisper::whisper_cancel_download,
            whisper::whisper_remove,
            whisper::whisper_transcribe,
        ])
        .build(tauri::generate_context!())
        .expect("échec de l'initialisation de Lutin");

    app.run(|app, event| {
        // Fermeture normale : le serveur est tué avant la fin du processus. Le Job Object
        // (Windows) couvre le reste, plantage compris.
        if let RunEvent::Exit = event {
            app.state::<ServerManager>().shutdown();
        }
    });
}
