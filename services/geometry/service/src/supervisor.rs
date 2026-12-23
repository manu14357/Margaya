//! Runs a job in a process of its own and cleans up after it, whatever
//! happens to that process or to the caller.

use crate::fetch;
use crate::job::{self, Job, WrittenFailure};
use crate::sandbox;
use margaya_geometry_core::contract::Task;
use margaya_geometry_core::error::{Code, Failure, Outcome};
use margaya_geometry_core::limits::Limits;
use margaya_geometry_core::sniff::sniff;
use std::os::unix::process::ExitStatusExt;
use std::path::Path;
use std::process::{ExitStatus, Stdio};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::time::{Instant, timeout_at};

const MB: u64 = 1024 * 1024;
const FOLDER: &str = "margaya-geometry-";

pub struct Order {
    pub task: Task,
    pub address: String,
    pub file_name: String,
    pub limits: Limits,
    pub threads: u32,
}

/// The files a job left.
pub struct Results {
    pub result: Vec<u8>,
    pub model: Option<Vec<u8>>,
    pub picture: Option<Vec<u8>>,
    /// Bytes fetched, for the log.
    pub length: u64,
}

fn too_slow(limits: &Limits) -> Failure {
    let seconds = limits.max_seconds;
    Failure::new(
        Code::TimeLimit,
        format!("The job took longer than {seconds} seconds."),
    )
}

/// Folders left by a service that was killed.
pub fn sweep(work: &Path) {
    for entry in std::fs::read_dir(work).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(FOLDER) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

pub async fn run(client: &reqwest::Client, work: &Path, order: Order) -> Outcome<Results> {
    let start = Instant::now();
    let end = start + Duration::from_secs(order.limits.max_seconds);
    // Gone with everything in it when this function ends.
    let folder = tempfile::Builder::new()
        .prefix(FOLDER)
        .tempdir_in(work)
        .map_err(|_| Failure::new(Code::Internal, "The work folder cannot be written."))?;
    let source = folder.path().join(job::SOURCE);
    let fetched = timeout_at(
        end,
        fetch::fetch(client, &order.address, &source, order.limits.max_bytes),
    )
    .await
    .map_err(|_| too_slow(&order.limits))??;
    let format = sniff(&fetched.head, fetched.length, &order.file_name).ok_or_else(|| {
        Failure::new(
            Code::UnknownFormat,
            "This is not a CAD or mesh file the service reads.",
        )
    })?;
    let job = Job {
        task: order.task,
        format,
        file_name: order.file_name,
        limits: order.limits,
        seconds: end.saturating_duration_since(Instant::now()).as_secs_f64(),
        download_ms: start.elapsed().as_millis() as u64,
        threads: order.threads,
    };
    let (status, said) = child(&job, folder.path(), end).await?;
    let read = |name: &str| std::fs::read(folder.path().join(name)).ok();
    if status.success() {
        return Ok(Results {
            result: read(job::RESULT)
                .ok_or_else(|| Failure::new(Code::Internal, "The job left no result."))?,
            model: read(job::MODEL),
            picture: read(job::PICTURE),
            length: fetched.length,
        });
    }
    let written = (status.code() == Some(job::FAILED as i32))
        .then(|| read(job::FAILURE))
        .flatten()
        .and_then(|bytes| serde_json::from_slice::<WrittenFailure>(&bytes).ok())
        .and_then(|written| Some(Failure::new(Code::parse(&written.code)?, written.message)));
    Err(written.unwrap_or_else(|| why(status, &said)))
}

/// What ended a process that could not say it itself.
fn why(status: ExitStatus, said: &str) -> Failure {
    let killed = status.signal() == Some(libc::SIGKILL);
    if killed
        || status.code() == Some(sandbox::OUT_OF_MEMORY)
        || said.contains("memory allocation of")
        || said.contains("bad_alloc")
    {
        return Failure::new(
            Code::MemoryLimit,
            "The model needs more memory than one job may use.",
        );
    }
    if status.signal() == Some(libc::SIGXCPU) {
        return Failure::new(Code::TimeLimit, "The job used too much processor time.");
    }
    Failure::new(Code::Crashed, "The file made the CAD kernel stop.")
}

async fn child(job: &Job, folder: &Path, end: Instant) -> Outcome<(ExitStatus, String)> {
    let internal = |_| Failure::new(Code::Internal, "The job's process could not be started.");
    let most = sandbox::Most {
        memory: job.limits.max_memory_mb * MB,
        seconds: job.limits.max_seconds * u64::from(job.threads) + 5,
        file_bytes: job.limits.max_glb_bytes + 256 * MB,
    };
    let parent = std::process::id();
    let mut command = Command::new(std::env::current_exe().map_err(internal)?);
    command
        .arg("job")
        // The token is in the environment; the job gets none of it.
        .env_clear()
        .current_dir(folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // SAFETY: `limit` makes only plain system calls, as a new process must.
    unsafe { command.pre_exec(move || sandbox::limit(&most, parent)) };
    let mut child = command.spawn().map_err(internal)?;
    let orders = serde_json::to_vec(job).map_err(|_| Failure::new(Code::Internal, "No job."))?;
    let (stdin, stderr) = (child.stdin.take(), child.stderr.take());
    let talk = async {
        if let Some(mut stdin) = stdin {
            // A process that ended early closes this; its status says why.
            let _ = stdin.write_all(&orders).await;
        }
        let mut said = Vec::new();
        if let Some(stderr) = stderr {
            let _ = stderr.take(16 * 1024).read_to_end(&mut said).await;
        }
        (child.wait().await, said)
    };
    let ended = timeout_at(end, talk).await;
    match ended {
        Ok((status, said)) => {
            let status = status.map_err(internal)?;
            Ok((status, String::from_utf8_lossy(&said).into_owned()))
        }
        Err(_) => {
            // Waits until it is gone, so it writes nothing after the clean-up.
            let _ = child.kill().await;
            Err(too_slow(&job.limits))
        }
    }
}
