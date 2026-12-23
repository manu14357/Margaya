//! The geometry service. One program with three jobs: `margaya-geometry`
//! serves HTTP, `margaya-geometry job` does one job in a process of its own,
//! and `margaya-geometry health` asks a running service if it is well.

mod fetch;
mod job;
mod multipart;
mod sandbox;
mod server;
mod settings;
mod supervisor;

use std::process::ExitCode;

fn main() -> ExitCode {
    match std::env::args().nth(1).as_deref() {
        None => serve(),
        Some("job") => job::main(),
        Some("health") => server::ask_health(),
        Some(_) => {
            eprintln!("Usage: margaya-geometry [health]");
            ExitCode::from(2)
        }
    }
}

fn serve() -> ExitCode {
    let settings = match settings::Settings::read(|name| std::env::var(name).ok()) {
        Ok(settings) => settings,
        Err(problem) => {
            eprintln!("{problem}");
            return ExitCode::from(2);
        }
    };
    sandbox::hide_memory();
    let served = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .and_then(|runtime| runtime.block_on(server::run(settings)));
    match served {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("The geometry service stopped: {error}");
            ExitCode::FAILURE
        }
    }
}
