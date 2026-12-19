//! Mot de passe du serveur : tiré ici, transmis au serveur et au frontend, jamais journalisé.

use std::fmt::{self, Write as _};

use serde::{Serialize, Serializer};

/// 32 octets, soit la taille que le serveur tire lui-même quand on ne lui fournit rien.
const PASSWORD_BYTES: usize = 32;

const REDACTED: &str = "***";

/// Chaîne secrète. `Debug` la masque, pour qu'aucun `{:?}` ne puisse la faire fuiter.
#[derive(Clone, PartialEq, Eq)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// Tire un mot de passe du générateur aléatoire du système d'exploitation.
    pub fn generate() -> Result<Self, getrandom::Error> {
        let mut bytes = [0u8; PASSWORD_BYTES];
        getrandom::fill(&mut bytes)?;
        // Hexadécimal : rien à échapper, ni dans une variable d'environnement ni dans un
        // en-tête HTTP Basic (où `:` sépare l'utilisateur du mot de passe).
        let mut hex = String::with_capacity(PASSWORD_BYTES * 2);
        for byte in bytes {
            write!(hex, "{byte:02x}").expect("écrire dans une String ne peut pas échouer");
        }
        Ok(Self(hex))
    }

    pub fn expose(&self) -> &str {
        &self.0
    }

    /// Masque le secret partout où il apparaît dans `text` (détails d'erreur, sorties du serveur).
    pub fn redact(&self, text: &str) -> String {
        if self.0.is_empty() {
            return text.to_owned();
        }
        text.replace(&self.0, REDACTED)
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Secret({REDACTED})")
    }
}

impl Serialize for Secret {
    /// Seul chemin de sortie voulu : la réponse de `server_connect` vers la webview.
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_64_lowercase_hex_characters() {
        let secret = Secret::generate().unwrap();
        assert_eq!(secret.expose().len(), 64);
        assert!(
            secret
                .expose()
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        );
    }

    #[test]
    fn generates_a_different_secret_each_time() {
        assert_ne!(Secret::generate().unwrap(), Secret::generate().unwrap());
    }

    #[test]
    fn debug_never_shows_the_value() {
        let secret = Secret::new("s3cr3t-value");
        assert_eq!(format!("{secret:?}"), "Secret(***)");
    }

    #[test]
    fn redacts_every_occurrence() {
        let secret = Secret::new("abc123");
        assert_eq!(
            secret.redact("mot de passe abc123, encore abc123."),
            "mot de passe ***, encore ***."
        );
    }

    #[test]
    fn redacting_with_an_empty_secret_leaves_the_text_alone() {
        assert_eq!(Secret::new("").redact("rien à cacher"), "rien à cacher");
    }

    #[test]
    fn serializes_as_a_plain_string() {
        assert_eq!(
            serde_json::to_value(Secret::new("abc")).unwrap(),
            serde_json::json!("abc")
        );
    }
}
