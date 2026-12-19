//! Ligne de commande du CLI OpenCode.
//!
//! Les arguments sont toujours des constantes de Lutin : rien ne vient du frontend ni d'une
//! saisie. Les contrôles ci-dessous sont là pour que cela reste vrai si le code évolue.

use std::path::Path;
use std::process::Command;

/// Prépare `cli args…`. Sous Windows, un script `.cmd` (le lanceur que crée npm, par
/// exemple) passe par `cmd.exe`, seul capable de l'exécuter.
pub fn cli_command(cli: &Path, args: &[&str]) -> Result<Command, String> {
    #[cfg(windows)]
    if batch::is_batch_script(cli) {
        return batch::command(cli, args);
    }

    let mut command = Command::new(cli);
    command.args(args);
    Ok(command)
}

#[cfg(windows)]
mod batch {
    use std::env;
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    pub fn is_batch_script(path: &Path) -> bool {
        path.extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                extension.eq_ignore_ascii_case("cmd") || extension.eq_ignore_ascii_case("bat")
            })
    }

    pub fn command(script: &Path, args: &[&str]) -> Result<Command, String> {
        let line = command_line(script, args)?;
        let mut command = Command::new(cmd_exe());
        // /D : ignore les commandes AutoRun du registre. /V:OFF : pas d'expansion retardée,
        // un `!` reste un `!`. /S : cmd retire les deux guillemets extérieurs et rien d'autre.
        // `raw_arg` : la bibliothèque standard échapperait les guillemets à la manière des
        // programmes C, que cmd ne comprend pas.
        command.args(["/D", "/V:OFF", "/S", "/C"]).raw_arg(line);
        Ok(command)
    }

    /// Texte remis à `cmd /S /C` : `""C:\chemin\script.cmd" arg1 arg2"`.
    pub fn command_line(script: &Path, args: &[&str]) -> Result<String, String> {
        let script = script
            .to_str()
            .ok_or("chemin du script non représentable en Unicode")?;
        // Entre guillemets, cmd n'interprète plus que le guillemet lui-même et `%` (expansion
        // de variables). Un chemin qui en contient est refusé plutôt qu'échappé à moitié.
        if script.contains(['"', '%']) || script.chars().any(char::is_control) {
            return Err(
                "chemin du script contenant un caractère spécial pour cmd (\" ou %)".to_owned(),
            );
        }

        let mut line = format!("\"\"{script}\"");
        for arg in args {
            if !is_plain_argument(arg) {
                return Err(format!("argument refusé pour un lancement via cmd : {arg}"));
            }
            line.push(' ');
            line.push_str(arg);
        }
        line.push('"');
        Ok(line)
    }

    /// Lettres, chiffres et une ponctuation sans effet dans cmd : de quoi écrire nos options
    /// et nos URL, sans jamais avoir à mettre un argument entre guillemets.
    fn is_plain_argument(arg: &str) -> bool {
        !arg.is_empty()
            && arg
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"-._:/".contains(&byte))
    }

    /// Le `cmd.exe` du système, par son chemin complet : un `cmd.exe` posé à côté de Lutin
    /// ou plus haut dans le PATH ne doit pas pouvoir prendre sa place.
    fn cmd_exe() -> PathBuf {
        match env::var_os("SystemRoot") {
            Some(root) if !root.is_empty() => PathBuf::from(root).join("System32").join("cmd.exe"),
            _ => PathBuf::from("cmd.exe"),
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use std::fs;
    use std::path::PathBuf;
    use std::process::Stdio;

    use super::batch::command_line;
    use super::cli_command;

    /// Dossier temporaire au nom piégeux, supprimé à la fin du test.
    struct ScratchDir(PathBuf);

    impl ScratchDir {
        fn new(label: &str) -> Self {
            let unique = format!("lutin test ({label}) & co {}", std::process::id());
            let path = std::env::temp_dir().join(unique);
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for ScratchDir {
        fn drop(&mut self) {
            if let Err(error) = fs::remove_dir_all(&self.0) {
                eprintln!("dossier de test non supprimé : {error}");
            }
        }
    }

    #[test]
    fn wraps_the_script_and_its_arguments_in_one_pair_of_quotes() {
        let line = command_line(
            r"C:\Program Files (x86)\npm\opencode.cmd".as_ref(),
            &["--version"],
        )
        .unwrap();
        assert_eq!(
            line,
            r#"""C:\Program Files (x86)\npm\opencode.cmd" --version""#
        );
    }

    #[test]
    fn refuses_script_paths_that_cmd_would_expand() {
        assert!(command_line(r"C:\outils\%TEMP%\opencode.cmd".as_ref(), &["--version"]).is_err());
        assert!(command_line("C:\\outils\\a\"b\\opencode.cmd".as_ref(), &["--version"]).is_err());
    }

    #[test]
    fn refuses_arguments_that_cmd_would_interpret() {
        let script = r"C:\outils\opencode.cmd".as_ref();
        for arg in [
            "a&b", "a|b", "a b", "%PATH%", "a^b", "\"a\"", "a>b", "(a)", "a;b", "a,b", "a=b",
            "!a!", "",
        ] {
            assert!(
                command_line(script, &[arg]).is_err(),
                "« {arg} » aurait dû être refusé"
            );
        }
    }

    #[test]
    fn runs_a_real_script_from_a_path_with_spaces_and_parentheses() {
        let dir = ScratchDir::new("x86");
        let script = dir.0.join("echo-args.cmd");
        fs::write(&script, "@echo off\r\necho ARGS=%*\r\n").unwrap();

        let output = cli_command(&script, &["--cors", "http://localhost:1420", "--port", "0"])
            .unwrap()
            .stdin(Stdio::null())
            .output()
            .unwrap();

        assert!(
            output.status.success(),
            "stderr : {}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert_eq!(
            String::from_utf8_lossy(&output.stdout).trim(),
            "ARGS=--cors http://localhost:1420 --port 0"
        );
    }

    #[test]
    fn runs_executables_directly() {
        let command = cli_command(r"C:\outils\opencode-cli.exe".as_ref(), &["--version"]).unwrap();
        assert_eq!(command.get_program(), r"C:\outils\opencode-cli.exe");
        assert_eq!(command.get_args().collect::<Vec<_>>(), ["--version"]);
    }
}
