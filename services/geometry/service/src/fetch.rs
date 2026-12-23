use margaya_geometry_core::access::AllowedHosts;
use margaya_geometry_core::error::{Code, Failure, Outcome};
use margaya_geometry_core::sniff::HEAD_BYTES;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;

/// Looks up names, and drops the addresses a file may never come from.
struct Lookup(AllowedHosts);

impl Resolve for Lookup {
    fn resolve(&self, name: Name) -> Resolving {
        let hosts = self.0.clone();
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0))
                .await?
                .filter(|address| hosts.may_connect(address.ip()))
                .collect();
            if found.is_empty() {
                return Err("no usable address".into());
            }
            Ok(Box::new(found.into_iter()) as Addrs)
        })
    }
}

/// A client that goes only where it is sent: no redirects, no proxy from the
/// environment, no cookies.
pub fn client(hosts: &AllowedHosts) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .dns_resolver(Arc::new(Lookup(hosts.clone())))
        .user_agent("margaya-geometry")
        .build()
}

pub struct Fetched {
    pub head: Vec<u8>,
    pub length: u64,
}

/// Writes the file to `into`. The error never says the address: it carries a
/// signature that opens the file.
pub async fn fetch(
    client: &reqwest::Client,
    address: &str,
    into: &Path,
    most: u64,
) -> Outcome<Fetched> {
    let gone = |message: &str| Failure::new(Code::SourceUnavailable, message);
    let too_large = || {
        Failure::new(
            Code::FileTooLarge,
            format!("The file is larger than {} MB.", most.div_ceil(1024 * 1024)),
        )
    };
    let mut answer = client
        .get(address)
        .send()
        .await
        .map_err(|_| gone("The file's host could not be reached."))?;
    if answer.status() != reqwest::StatusCode::OK {
        let status = answer.status().as_u16();
        return Err(gone(&format!(
            "The file's host answered with status {status}."
        )));
    }
    if answer.content_length().is_some_and(|length| length > most) {
        return Err(too_large());
    }
    let full = |_| {
        Failure::new(
            Code::FileTooLarge,
            "The file does not fit in the service's work folder.",
        )
    };
    let mut file = tokio::fs::File::create(into)
        .await
        .map_err(|_| Failure::new(Code::Internal, "The work folder cannot be written."))?;
    let mut fetched = Fetched {
        head: Vec::new(),
        length: 0,
    };
    while let Some(bytes) = answer
        .chunk()
        .await
        .map_err(|_| gone("The file's host stopped sending before the end."))?
    {
        fetched.length += bytes.len() as u64;
        // The host may send more than it announced.
        if fetched.length > most {
            return Err(too_large());
        }
        let missing = HEAD_BYTES.saturating_sub(fetched.head.len());
        fetched.head.extend(&bytes[..bytes.len().min(missing)]);
        file.write_all(&bytes).await.map_err(full)?;
    }
    file.flush().await.map_err(full)?;
    if fetched.length == 0 {
        return Err(Failure::new(Code::Empty, "The file is empty."));
    }
    Ok(fetched)
}
