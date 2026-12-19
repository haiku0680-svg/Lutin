//! Commandes du serveur offertes à la webview. Aucune ne prend d'argument : le frontend ne peut ni
//! désigner un binaire à lancer, ni ajouter quoi que ce soit à sa ligne de commande.

use std::sync::Arc;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::server::{ExitListener, ServerConnection, ServerError, ServerErrorKind, ServerManager};

/// Reçu par le frontend quand le serveur meurt sans que Lutin l'ait demandé.
const SERVER_EXITED_EVENT: &str = "lutin://server-exited";

#[derive(Clone, Serialize)]
struct ServerExited {
    /// Code de sortie du serveur ; `null` s'il n'en a pas laissé (tué par un signal).
    code: Option<i32>,
}

/// Renvoie la connexion au serveur en cours s'il est vivant ; sinon le (re)lance.
#[tauri::command]
pub async fn server_connect(app: AppHandle) -> Result<ServerConnection, ServerError> {
    run_off_the_main_thread(app, ServerManager::connect).await
}

/// Tue le serveur en cours et en lance un neuf.
#[tauri::command]
pub async fn server_restart(app: AppHandle) -> Result<ServerConnection, ServerError> {
    run_off_the_main_thread(app, ServerManager::restart).await
}

/// Un démarrage peut durer trente secondes. Tauri exécute les commandes synchrones sur le
/// fil principal et les autres sur ses fils asynchrones : dans les deux cas l'attente
/// gèlerait autre chose que cet appel, d'où le fil bloquant dédié.
async fn run_off_the_main_thread(
    app: AppHandle,
    action: fn(&ServerManager, ExitListener) -> Result<ServerConnection, ServerError>,
) -> Result<ServerConnection, ServerError> {
    let task = tauri::async_runtime::spawn_blocking(move || {
        let on_exit = exit_listener(app.clone());
        action(&app.state::<ServerManager>(), on_exit)
    });
    task.await.unwrap_or_else(|error| {
        Err(ServerError::new(
            ServerErrorKind::SpawnFailed,
            "Le lancement du serveur OpenCode a échoué de façon inattendue.",
        )
        .with_detail(error.to_string()))
    })
}

fn exit_listener(app: AppHandle) -> ExitListener {
    Arc::new(move |code| {
        if let Err(error) = app.emit(SERVER_EXITED_EVENT, ServerExited { code }) {
            eprintln!("[lutin] événement {SERVER_EXITED_EVENT} non émis : {error}");
        }
    })
}
