//! Erreur renvoyée au frontend par les commandes `server_*`.

use std::fmt;

use serde::Serialize;

/// Familles d'échec que le frontend sait distinguer (`ServerError.kind` côté TypeScript).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ServerErrorKind {
    CliNotFound,
    CliTooOld,
    SpawnFailed,
    StartupTimeout,
    ExitedEarly,
}

/// Rejet d'une commande, sérialisé tel quel vers la webview.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ServerError {
    pub kind: ServerErrorKind,
    /// Phrase en français, affichable telle quelle à l'utilisateur.
    pub message: String,
    /// Détail technique (chemins testés, fin de stderr…). Jamais le mot de passe du serveur.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl ServerError {
    pub fn new(kind: ServerErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            detail: None,
        }
    }

    pub fn with_detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }
}

impl fmt::Display for ServerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)?;
        if let Some(detail) = &self.detail {
            write!(f, " ({detail})")?;
        }
        Ok(())
    }
}

impl std::error::Error for ServerError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_kind_in_kebab_case_and_omits_missing_detail() {
        let error = ServerError::new(ServerErrorKind::CliNotFound, "OpenCode est introuvable.");
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({ "kind": "cli-not-found", "message": "OpenCode est introuvable." })
        );
    }

    #[test]
    fn serializes_every_kind_as_the_frontend_expects() {
        let kinds = [
            (ServerErrorKind::CliNotFound, "cli-not-found"),
            (ServerErrorKind::CliTooOld, "cli-too-old"),
            (ServerErrorKind::SpawnFailed, "spawn-failed"),
            (ServerErrorKind::StartupTimeout, "startup-timeout"),
            (ServerErrorKind::ExitedEarly, "exited-early"),
        ];
        for (kind, expected) in kinds {
            assert_eq!(
                serde_json::to_value(kind).unwrap(),
                serde_json::json!(expected)
            );
        }
    }

    #[test]
    fn serializes_detail_when_present() {
        let error = ServerError::new(ServerErrorKind::ExitedEarly, "Arrêt prématuré.")
            .with_detail("code 1");
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::json!({ "kind": "exited-early", "message": "Arrêt prématuré.", "detail": "code 1" })
        );
    }
}
