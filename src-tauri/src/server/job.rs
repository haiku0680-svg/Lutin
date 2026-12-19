//! Job Object Windows : les processus qu'on y place sont tués quand son dernier handle se
//! ferme. Ce handle, seul Lutin le détient ; le système le ferme donc à la fin de Lutin,
//! que ce soit une sortie normale ou un plantage.

use std::ffi::c_void;
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::os::windows::process::{ChildExt, CommandExt};
use std::process::{Child, Command};
use std::ptr;

use windows_sys::Win32::Foundation::HANDLE;
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject, TerminateJobObject,
};
use windows_sys::Win32::System::Threading::{CREATE_NO_WINDOW, CREATE_SUSPENDED, ResumeThread};

/// Code de sortie des processus tués avec le job (celui qu'emploie aussi `Child::kill`).
const KILLED_EXIT_CODE: u32 = 1;

pub struct KillOnCloseJob(OwnedHandle);

impl KillOnCloseJob {
    pub fn new() -> io::Result<Self> {
        // SAFETY: les deux pointeurs nuls sont des valeurs admises (sécurité par défaut, job
        // sans nom). Sans attributs de sécurité, le handle n'est pas héritable : aucun
        // processus enfant ne peut le garder ouvert à notre place.
        let raw = unsafe { CreateJobObjectW(ptr::null(), ptr::null()) };
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: `raw` vient d'être créé, il est valide et nous en sommes l'unique propriétaire.
        let job = Self(unsafe { OwnedHandle::from_raw_handle(raw) });

        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: `limits` est du type qu'annonce `JobObjectExtendedLimitInformation`, reste
        // en vie pendant l'appel, et la taille transmise est la sienne.
        let done = unsafe {
            SetInformationJobObject(
                job.raw(),
                JobObjectExtendedLimitInformation,
                (&raw const limits).cast::<c_void>(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        };
        check(done)?;
        Ok(job)
    }

    /// Lance `command` sans fenêtre de console, déjà rattaché au job.
    pub fn spawn(&self, command: &mut Command) -> io::Result<Child> {
        // Suspendu au départ : tant qu'il n'est pas dans le job, le processus ne peut créer
        // aucun descendant, qui nous échapperait sinon.
        command.creation_flags(CREATE_NO_WINDOW | CREATE_SUSPENDED);
        let mut child = command.spawn()?;
        if let Err(error) = self.assign(&child).and_then(|()| resume(&child)) {
            // Ne jamais laisser derrière nous un processus figé hors de tout job.
            if let Err(cleanup) = child.kill().and_then(|()| child.wait()) {
                eprintln!("[lutin] processus suspendu non supprimé : {cleanup}");
            }
            return Err(error);
        }
        Ok(child)
    }

    /// Tue tous les processus du job : celui qu'on a lancé et ses descendants.
    pub fn terminate(&self) -> io::Result<()> {
        // SAFETY: le handle du job est valide tant que `self` existe.
        check(unsafe { TerminateJobObject(self.raw(), KILLED_EXIT_CODE) })
    }

    fn assign(&self, child: &Child) -> io::Result<()> {
        // SAFETY: les deux handles sont valides tant que `self` et `child` existent.
        check(unsafe { AssignProcessToJobObject(self.raw(), child.as_raw_handle()) })
    }

    fn raw(&self) -> HANDLE {
        self.0.as_raw_handle()
    }
}

fn resume(child: &Child) -> io::Result<()> {
    // SAFETY: le handle du fil principal est valide tant que `child` existe.
    let previous_suspend_count =
        unsafe { ResumeThread(child.main_thread_handle().as_raw_handle()) };
    if previous_suspend_count == u32::MAX {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

fn check(succeeded: windows_sys::core::BOOL) -> io::Result<()> {
    if succeeded == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}
