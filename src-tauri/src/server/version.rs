//! Versions du CLI OpenCode : lecture de ce qu'affiche `--version` et comparaison semver.

use std::cmp::Ordering;
use std::fmt;

/// Première version majeure dont l'API HTTP est celle que parle Lutin (celle de la v1 est
/// incompatible).
pub const MIN_SUPPORTED_MAJOR: u64 = 2;

#[derive(Debug, Clone)]
pub struct CliVersion {
    major: u64,
    minor: u64,
    patch: u64,
    /// Pré-version, sans son tiret : `beta.1` pour `2.5.0-beta.1`.
    pre: Option<String>,
}

impl CliVersion {
    /// Lit `2.4.2`, `v2.4.2`, `2.5.0-beta.1` ou `2.4.2+build`. `None` pour tout le reste.
    pub fn parse(text: &str) -> Option<Self> {
        let text = text.strip_prefix(['v', 'V']).unwrap_or(text);
        // Les métadonnées de build ne comptent pas dans une comparaison semver.
        let text = text
            .split_once('+')
            .map_or(text, |(version, _build)| version);
        let (core, pre) = match text.split_once('-') {
            Some((core, pre)) => (core, Some(pre)),
            None => (text, None),
        };

        let mut numbers = core.split('.');
        let major = parse_number(numbers.next()?)?;
        let minor = parse_number(numbers.next()?)?;
        let patch = parse_number(numbers.next()?)?;
        if numbers.next().is_some() {
            return None;
        }

        let pre = match pre {
            Some(pre) if is_pre_release(pre) => Some(pre.to_owned()),
            Some(_) => return None,
            None => None,
        };
        Some(Self {
            major,
            minor,
            patch,
            pre,
        })
    }

    pub fn is_supported(&self) -> bool {
        self.major >= MIN_SUPPORTED_MAJOR
    }
}

/// Extrait la version de la sortie de `--version` : `opencode v2.4.2` pour un CLI v2,
/// `1.19.6` tout court pour un v1. Le premier mot qui ressemble à une version l'emporte.
pub fn parse_version_output(output: &str) -> Option<CliVersion> {
    output.split_whitespace().find_map(CliVersion::parse)
}

fn parse_number(text: &str) -> Option<u64> {
    // `str::parse` accepterait un signe `+` en tête : on exige des chiffres, rien d'autre.
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn is_pre_release(text: &str) -> bool {
    text.split('.').all(|identifier| {
        !identifier.is_empty()
            && identifier
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
    })
}

impl fmt::Display for CliVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}.{}", self.major, self.minor, self.patch)?;
        if let Some(pre) = &self.pre {
            write!(f, "-{pre}")?;
        }
        Ok(())
    }
}

impl Ord for CliVersion {
    fn cmp(&self, other: &Self) -> Ordering {
        (self.major, self.minor, self.patch)
            .cmp(&(other.major, other.minor, other.patch))
            .then_with(|| match (&self.pre, &other.pre) {
                (None, None) => Ordering::Equal,
                // Une version finale passe devant ses propres pré-versions.
                (None, Some(_)) => Ordering::Greater,
                (Some(_), None) => Ordering::Less,
                (Some(left), Some(right)) => compare_pre_release(left, right),
            })
    }
}

impl PartialOrd for CliVersion {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

// L'égalité suit l'ordre semver plutôt que le texte : `2.5.0-beta.01` et `2.5.0-beta.1`
// désignent le même rang, et `Eq` doit rester cohérent avec `Ord`.
impl PartialEq for CliVersion {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == Ordering::Equal
    }
}

impl Eq for CliVersion {}

/// Règle 11.4 de semver : identifiant par identifiant, les numériques se comparent comme
/// des nombres et passent avant les alphanumériques ; à préfixe égal, le plus court d'abord.
fn compare_pre_release(left: &str, right: &str) -> Ordering {
    let mut left = left.split('.');
    let mut right = right.split('.');
    loop {
        let ordering = match (left.next(), right.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(a), Some(b)) => match (parse_number(a), parse_number(b)) {
                (Some(a), Some(b)) => a.cmp(&b),
                (Some(_), None) => Ordering::Less,
                (None, Some(_)) => Ordering::Greater,
                (None, None) => a.cmp(b),
            },
        };
        if ordering != Ordering::Equal {
            return ordering;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn version(text: &str) -> CliVersion {
        CliVersion::parse(text).unwrap_or_else(|| panic!("« {text} » devrait être une version"))
    }

    #[test]
    fn reads_the_v2_banner() {
        let parsed = parse_version_output("opencode v2.4.2").unwrap();
        assert_eq!(parsed.to_string(), "2.4.2");
        assert!(parsed.is_supported());
    }

    #[test]
    fn reads_the_bare_v1_number_and_rejects_it_as_too_old() {
        let parsed = parse_version_output("1.19.6").unwrap();
        assert_eq!(parsed.to_string(), "1.19.6");
        assert!(!parsed.is_supported());
    }

    #[test]
    fn tolerates_line_endings_and_surrounding_text() {
        assert_eq!(
            parse_version_output("opencode v2.4.2\r\n").unwrap(),
            version("2.4.2")
        );
        assert_eq!(
            parse_version_output("\n  1.19.6  \n").unwrap(),
            version("1.19.6")
        );
        assert_eq!(
            parse_version_output(
                "avertissement : mise à jour disponible\nopencode v2.4.2 (abc123)\n"
            )
            .unwrap(),
            version("2.4.2")
        );
    }

    #[test]
    fn keeps_the_pre_release_for_display() {
        let parsed = parse_version_output("opencode v2.5.0-beta.1").unwrap();
        assert_eq!(parsed.to_string(), "2.5.0-beta.1");
        assert!(parsed.is_supported());
    }

    #[test]
    fn ignores_build_metadata() {
        assert_eq!(version("2.4.2+20261203").to_string(), "2.4.2");
        assert_eq!(version("2.4.2+20261203"), version("2.4.2"));
    }

    #[test]
    fn rejects_empty_or_odd_outputs() {
        let odd = [
            "",
            "   \n\t",
            "opencode",
            "version inconnue",
            "v2",
            "2.4",
            "2.4.2.1",
            "2.x.1",
            "2..1",
            "+2.4.2",
            "-2.4.2",
            "2.4.2-",
            "2.4.2-beta..1",
            "2.4.2-bêta",
            "deux.quatre.deux",
            "99999999999999999999999.0.0",
            "127.0.0.1",
            "\u{1b}[32mopencode\u{1b}[0m",
            "'opencode' n'est pas reconnu en tant que commande interne",
        ];
        for output in odd {
            assert!(
                parse_version_output(output).is_none(),
                "« {output} » ne devrait rien donner"
            );
        }
    }

    #[test]
    fn major_ten_is_supported_even_though_it_sorts_before_two_as_text() {
        assert!(version("10.0.0").is_supported());
        assert!(version("10.0.0") > version("2.99.99"));
    }

    #[test]
    fn compares_numerically_not_lexically() {
        assert!(version("2.10.0") > version("2.9.9"));
        assert!(version("2.9.9") > version("2.4.2"));
        assert!(version("2.4.10") > version("2.4.9"));
        assert!(version("3.0.0") > version("2.99.0"));
    }

    #[test]
    fn orders_pre_releases_as_semver_does() {
        // L'exemple de la spécification semver, dans l'ordre croissant.
        let ascending = [
            "1.0.0-alpha",
            "1.0.0-alpha.1",
            "1.0.0-alpha.beta",
            "1.0.0-beta",
            "1.0.0-beta.2",
            "1.0.0-beta.11",
            "1.0.0-rc.1",
            "1.0.0",
        ];
        for pair in ascending.windows(2) {
            assert!(
                version(pair[0]) < version(pair[1]),
                "{} devrait précéder {}",
                pair[0],
                pair[1]
            );
        }
    }

    #[test]
    fn equality_agrees_with_ordering() {
        assert_eq!(version("2.5.0-beta.01"), version("2.5.0-beta.1"));
        assert_eq!(version("v2.4.2"), version("2.4.2"));
        assert_ne!(version("2.4.2"), version("2.4.2-rc.1"));
    }
}
