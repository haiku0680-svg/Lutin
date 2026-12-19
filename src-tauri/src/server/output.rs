//! Lecture de la sortie standard de `opencode serve`.

use super::secret::Secret;

const LISTENING_PREFIX: &str = "server listening on ";
const PASSWORD_PREFIX: &str = "server password ";

/// Adresse sur laquelle on demande au serveur d'écouter (`--hostname`).
pub const LOOPBACK_HOST: &str = "127.0.0.1";

/// Ce qu'une ligne de la sortie du serveur nous apprend.
#[derive(Debug, PartialEq, Eq)]
pub enum ServerLine {
    /// Le serveur est prêt ; l'URL est normalisée, sans slash final.
    Listening(String),
    /// Le serveur annonce un mot de passe qu'il a tiré lui-même : c'est lui qui fait foi.
    Password(Secret),
    Other,
}

pub fn parse_server_line(line: &str) -> ServerLine {
    let line = line.trim();
    if let Some(rest) = line.strip_prefix(LISTENING_PREFIX) {
        return parse_loopback_url(rest).map_or(ServerLine::Other, ServerLine::Listening);
    }
    if let Some(rest) = line.strip_prefix(PASSWORD_PREFIX) {
        let password = rest.trim();
        if !password.is_empty() {
            return ServerLine::Password(Secret::new(password));
        }
    }
    ServerLine::Other
}

/// N'accepte que `http://127.0.0.1:<port>`, l'adresse demandée au lancement. Le frontend
/// enverra le mot de passe à cette URL, et la CSP n'autorise que cet hôte : toute autre
/// adresse lue sur la sortie d'un processus est donc ignorée plutôt que crue.
fn parse_loopback_url(text: &str) -> Option<String> {
    let url = text.split_whitespace().next()?.trim_end_matches('/');
    let port = url
        .strip_prefix("http://")?
        .strip_prefix(LOOPBACK_HOST)?
        .strip_prefix(':')?;
    // `str::parse` accepterait un signe `+` : on exige des chiffres seuls.
    if port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let port: u16 = port.parse().ok()?;
    if port == 0 {
        return None;
    }
    Some(format!("http://{LOOPBACK_HOST}:{port}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn listening(url: &str) -> ServerLine {
        ServerLine::Listening(url.to_owned())
    }

    #[test]
    fn reads_the_listening_line() {
        assert_eq!(
            parse_server_line("server listening on http://127.0.0.1:54163"),
            listening("http://127.0.0.1:54163")
        );
    }

    #[test]
    fn tolerates_line_endings_trailing_slash_and_trailing_text() {
        assert_eq!(
            parse_server_line("server listening on http://127.0.0.1:54163\r\n"),
            listening("http://127.0.0.1:54163")
        );
        assert_eq!(
            parse_server_line("server listening on http://127.0.0.1:4096/"),
            listening("http://127.0.0.1:4096")
        );
        assert_eq!(
            parse_server_line("server listening on http://127.0.0.1:4096 (pid 1234)"),
            listening("http://127.0.0.1:4096")
        );
    }

    #[test]
    fn accepts_the_port_range_limits() {
        assert_eq!(
            parse_server_line("server listening on http://127.0.0.1:1"),
            listening("http://127.0.0.1:1")
        );
        assert_eq!(
            parse_server_line("server listening on http://127.0.0.1:65535"),
            listening("http://127.0.0.1:65535")
        );
    }

    #[test]
    fn ignores_listening_lines_that_do_not_name_the_loopback_address() {
        let lines = [
            "server listening on",
            "server listening on ",
            "server listening on http://127.0.0.1",
            "server listening on http://127.0.0.1:",
            "server listening on http://127.0.0.1:0",
            "server listening on http://127.0.0.1:65536",
            "server listening on http://127.0.0.1:+4096",
            "server listening on http://127.0.0.1:4096/api",
            "server listening on http://127.0.0.1:4096@evil.example",
            "server listening on http://127.0.0.10:4096",
            "server listening on http://127.0.0.1.evil.example:4096",
            "server listening on http://localhost:4096",
            "server listening on http://0.0.0.0:4096",
            "server listening on http://evil.example:4096",
            "server listening on https://127.0.0.1:4096",
            "server listening on 127.0.0.1:4096",
            "Server listening on http://127.0.0.1:4096",
            "the server listening on http://127.0.0.1:4096",
        ];
        for line in lines {
            assert_eq!(parse_server_line(line), ServerLine::Other, "« {line} »");
        }
    }

    #[test]
    fn reads_the_password_line() {
        assert_eq!(
            parse_server_line("server password 3q2-8fZk_Xw\n"),
            ServerLine::Password(Secret::new("3q2-8fZk_Xw"))
        );
    }

    #[test]
    fn ignores_an_empty_password_line() {
        assert_eq!(parse_server_line("server password "), ServerLine::Other);
        assert_eq!(parse_server_line("server password"), ServerLine::Other);
    }

    #[test]
    fn ignores_everything_else() {
        for line in [
            "",
            "   ",
            "INFO service=server started",
            "password hunter2",
            "listening",
        ] {
            assert_eq!(parse_server_line(line), ServerLine::Other, "« {line} »");
        }
    }
}
