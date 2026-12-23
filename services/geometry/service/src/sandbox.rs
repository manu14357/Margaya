//! What a job's process may not do. It reads files made by strangers with a
//! large C++ library, so it is treated as if a file could take it over.

use seccompiler::{BpfProgram, SeccompAction, SeccompFilter, TargetArch};
use std::collections::BTreeMap;
use std::io;

pub struct Most {
    pub memory: u64,
    /// Processor time over all threads. The clock on the wall stops a job
    /// first; this is for a job whose parent is gone.
    pub seconds: u64,
    pub file_bytes: u64,
}

/// Runs in the new process before the program starts, so it may only make
/// plain system calls: no memory, no locks. `parent` is the service.
pub fn limit(most: &Most, parent: u32) -> io::Result<()> {
    let set = |what, most: u64| {
        let limit = libc::rlimit {
            rlim_cur: most,
            rlim_max: most,
        };
        // SAFETY: `limit` lives until the call returns.
        if unsafe { libc::setrlimit(what, &limit) } == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    };
    set(libc::RLIMIT_CORE, 0)?;
    set(libc::RLIMIT_DATA, most.memory)?;
    set(libc::RLIMIT_FSIZE, most.file_bytes)?;
    set(libc::RLIMIT_NOFILE, 64)?;
    set(libc::RLIMIT_CPU, most.seconds)?;
    // SAFETY: the calls take plain numbers.
    unsafe {
        libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
        // The service may have ended just before that.
        if libc::getppid() as u32 != parent {
            libc::_exit(1);
        }
    }
    Ok(())
}

/// The exit code of a job that fell over close to its memory limit.
pub const OUT_OF_MEMORY: i32 = 4;

/// A failed allocation deep in the CAD kernel often ends in a fault rather
/// than an error it can report. A fault while the process holds most of its
/// memory is taken as that, and said with its own exit code.
pub fn watch_memory() {
    extern "C" fn fallen(signal: libc::c_int) {
        // Only plain system calls here: the heap may be what failed.
        let mut most = libc::rlimit {
            rlim_cur: 0,
            rlim_max: 0,
        };
        let mut text = [0u8; 128];
        // SAFETY: the buffers live on this stack; all calls are safe in a
        // signal handler.
        unsafe {
            let file = libc::open(c"/proc/self/statm".as_ptr(), libc::O_RDONLY);
            let read = if file >= 0 {
                let read = libc::read(file, text.as_mut_ptr().cast(), text.len());
                libc::close(file);
                read
            } else {
                -1
            };
            libc::getrlimit(libc::RLIMIT_DATA, &mut most);
            // The sixth number is the data and stack, in pages.
            let mut numbers = [0u64; 7];
            let mut at = 0;
            for &byte in text.iter().take(read.max(0) as usize) {
                match byte {
                    b'0'..=b'9' if at < numbers.len() => {
                        numbers[at] = numbers[at] * 10 + u64::from(byte - b'0')
                    }
                    b' ' => at += 1,
                    _ => {}
                }
            }
            let page = libc::sysconf(libc::_SC_PAGESIZE).max(1) as u64;
            let used = numbers[5].saturating_mul(page);
            if most.rlim_cur != libc::RLIM_INFINITY && used >= most.rlim_cur / 10 * 8 {
                libc::_exit(OUT_OF_MEMORY);
            }
            libc::signal(signal, libc::SIG_DFL);
            libc::raise(signal);
        }
    }
    for signal in [libc::SIGSEGV, libc::SIGBUS, libc::SIGABRT] {
        // SAFETY: the handler only makes calls that are safe in one.
        unsafe { libc::signal(signal, fallen as *const () as libc::sighandler_t) };
    }
}

/// Another process of the same user could read this one's memory and
/// environment, where the token is. Not after this.
pub fn hide_memory() {
    // SAFETY: takes plain numbers.
    unsafe { libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0) };
}

/// Called by the job's process first of all: no network, no other program, no
/// look at other processes, whatever a file makes it do.
pub fn enter() -> Result<(), String> {
    // If the machine runs out of memory, this process goes and not the server.
    let _ = std::fs::write("/proc/self/oom_score_adj", "1000");
    let refused = [
        libc::SYS_socket,
        libc::SYS_socketpair,
        libc::SYS_connect,
        libc::SYS_bind,
        libc::SYS_listen,
        libc::SYS_execve,
        libc::SYS_execveat,
        libc::SYS_ptrace,
        libc::SYS_process_vm_readv,
        libc::SYS_process_vm_writev,
        libc::SYS_pidfd_getfd,
        libc::SYS_io_uring_setup,
        libc::SYS_bpf,
        libc::SYS_perf_event_open,
        libc::SYS_keyctl,
        libc::SYS_add_key,
        libc::SYS_mount,
        libc::SYS_unshare,
        libc::SYS_setns,
        libc::SYS_symlinkat,
        libc::SYS_linkat,
    ];
    let arch = TargetArch::try_from(std::env::consts::ARCH).map_err(|error| error.to_string())?;
    let program: BpfProgram = SeccompFilter::new(
        refused
            .into_iter()
            .map(|call| (call, Vec::new()))
            .collect::<BTreeMap<_, _>>(),
        SeccompAction::Allow,
        SeccompAction::Errno(libc::EPERM as u32),
        arch,
    )
    .and_then(BpfProgram::try_from)
    .map_err(|error| error.to_string())?;
    // Also takes away the right to gain new rights.
    seccompiler::apply_filter(&program).map_err(|error| error.to_string())
}
