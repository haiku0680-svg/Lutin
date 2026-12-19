//! Processus enfant qui ne peut pas survivre à Lutin.

use std::io;
use std::process::{ChildStderr, ChildStdout, Command, ExitStatus};

#[cfg(windows)]
use super::job::KillOnCloseJob;

/// Sous Windows, le processus naît dans un Job Object : lui et ses descendants meurent
/// avec Lutin, même si Lutin plante. Ailleurs, on fait au mieux : il est tué à l'abandon
/// de cette valeur, donc à la fermeture normale de l'app.
pub struct OwnedChild {
    child: std::process::Child,
    #[cfg(windows)]
    job: KillOnCloseJob,
}

impl OwnedChild {
    pub fn spawn(command: &mut Command) -> io::Result<Self> {
        #[cfg(windows)]
        {
            let job = KillOnCloseJob::new()?;
            let child = job.spawn(command)?;
            Ok(Self { child, job })
        }
        #[cfg(not(windows))]
        {
            Ok(Self {
                child: command.spawn()?,
            })
        }
    }

    pub fn id(&self) -> u32 {
        self.child.id()
    }

    pub fn take_stdout(&mut self) -> Option<ChildStdout> {
        self.child.stdout.take()
    }

    pub fn take_stderr(&mut self) -> Option<ChildStderr> {
        self.child.stderr.take()
    }

    pub fn try_wait(&mut self) -> io::Result<Option<ExitStatus>> {
        self.child.try_wait()
    }

    /// Tue le processus (et, sous Windows, tous ses descendants) puis attend sa fin.
    /// Sans effet sur un processus déjà terminé, dont on obtient alors le vrai code de sortie.
    pub fn kill(&mut self) -> io::Result<ExitStatus> {
        #[cfg(windows)]
        let tree = self.job.terminate();
        #[cfg(not(windows))]
        let tree: io::Result<()> = Ok(());

        // Même si le job a refusé, on tue au moins le processus direct.
        self.child.kill()?;
        let status = self.child.wait()?;
        tree.map(|()| status)
    }
}

impl Drop for OwnedChild {
    fn drop(&mut self) {
        // Filet pour tous les chemins d'erreur : aucun processus lancé ne reste orphelin.
        if let Err(error) = self.kill() {
            eprintln!("[lutin] arrêt d'un processus enfant impossible : {error}");
        }
    }
}
