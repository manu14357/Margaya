use margaya_geometry_core::access::{AllowedHosts, Token};
use margaya_geometry_core::limits::{Limits, number};
use std::path::PathBuf;

#[derive(Clone)]
pub struct Settings {
    pub token: Token,
    pub hosts: AllowedHosts,
    pub limits: Limits,
    pub port: u16,
    /// Jobs at the same time. Each may use the whole memory limit.
    pub jobs: usize,
    pub threads: u32,
    pub work: PathBuf,
}

impl Settings {
    pub fn read(get: impl Fn(&str) -> Option<String>) -> Result<Settings, String> {
        let cores = std::thread::available_parallelism().map_or(1, |count| count.get() as u64);
        Ok(Settings {
            token: Token::new(&get("GEOMETRY_SERVICE_TOKEN").unwrap_or_default())?,
            hosts: AllowedHosts::parse(&get("GEOMETRY_ALLOWED_HOSTS").unwrap_or_default())?,
            limits: Limits::from_settings(&get)?,
            port: number(&get, "GEOMETRY_PORT", 8090, 1, 65_535)? as u16,
            jobs: number(&get, "GEOMETRY_MAX_JOBS", 1, 1, 64)? as usize,
            threads: number(&get, "GEOMETRY_JOB_THREADS", cores.min(4), 1, 256)? as u32,
            work: get("GEOMETRY_WORK_DIR")
                .filter(|folder| !folder.is_empty())
                .map_or_else(std::env::temp_dir, PathBuf::from),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_token_and_the_hosts_are_required() {
        let read = |token: &str, hosts: &str| {
            let (token, hosts) = (token.to_owned(), hosts.to_owned());
            Settings::read(move |name| match name {
                "GEOMETRY_SERVICE_TOKEN" => Some(token.clone()),
                "GEOMETRY_ALLOWED_HOSTS" => Some(hosts.clone()),
                _ => None,
            })
        };
        let token = "x".repeat(32);
        assert!(
            read("", "api")
                .err()
                .unwrap()
                .contains("GEOMETRY_SERVICE_TOKEN")
        );
        assert!(
            read(&token, "")
                .err()
                .unwrap()
                .contains("GEOMETRY_ALLOWED_HOSTS")
        );
        let settings = read(&token, "api:1337").unwrap();
        assert_eq!((settings.port, settings.jobs), (8090, 1));
    }
}
