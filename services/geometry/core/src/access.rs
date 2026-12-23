use crate::error::{Code, Failure, Outcome};
use sha2::{Digest, Sha256};
use std::net::IpAddr;
use subtle::ConstantTimeEq;
use url::{Host, Url};

/// The shortest token the service starts with.
pub const SHORTEST_TOKEN: usize = 32;

/// The bearer token, kept as a hash so comparing takes the same time for
/// every guess, whatever its length.
#[derive(Clone)]
pub struct Token([u8; 32]);

impl Token {
    pub fn new(secret: &str) -> Result<Token, String> {
        if secret.trim().len() < SHORTEST_TOKEN {
            return Err(format!(
                "GEOMETRY_SERVICE_TOKEN needs at least {SHORTEST_TOKEN} characters. Make one with: openssl rand -hex 32"
            ));
        }
        Ok(Token(Sha256::digest(secret.trim()).into()))
    }

    pub fn check(&self, header: Option<&str>) -> Outcome<()> {
        let given = header
            .and_then(|header| header.split_once(' '))
            .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
            .map(|(_, given)| given.trim())
            .unwrap_or("");
        let given: [u8; 32] = Sha256::digest(given).into();
        if bool::from(self.0.ct_eq(&given)) {
            Ok(())
        } else {
            Err(Failure::new(
                Code::Unauthorized,
                "The access token is missing or wrong.",
            ))
        }
    }
}

/// The only hosts a file may come from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AllowedHosts(Vec<(String, Option<u16>)>);

impl AllowedHosts {
    /// `api:1337, files.example.com`. An entry without a port allows 80 for
    /// http and 443 for https.
    pub fn parse(text: &str) -> Result<AllowedHosts, String> {
        let mut entries = Vec::new();
        for entry in text
            .split(',')
            .map(str::trim)
            .filter(|entry| !entry.is_empty())
        {
            let url = Url::parse(&format!("http://{entry}/"))
                .ok()
                .filter(|url| {
                    url.path() == "/"
                        && url.query().is_none()
                        && url.fragment().is_none()
                        && url.username().is_empty()
                        && !entry.contains(['/', '*'])
                })
                .ok_or_else(|| {
                    format!("GEOMETRY_ALLOWED_HOSTS has a wrong entry: {entry}. Write host or host:port.")
                })?;
            // The parser drops ":80", which is http's own port.
            let port = url.port().or(entry.ends_with(":80").then_some(80));
            entries.push((url.host_str().unwrap_or_default().to_owned(), port));
        }
        if entries.is_empty() {
            return Err(
                "GEOMETRY_ALLOWED_HOSTS is empty. Name the host the files come from.".into(),
            );
        }
        Ok(AllowedHosts(entries))
    }

    /// The address when it is http(s) to an allowed host. The URL parser has
    /// already turned odd spellings of an IP address into the plain one.
    pub fn check(&self, address: &str) -> Outcome<Url> {
        let url = Url::parse(address)
            .map_err(|_| Failure::bad_request("sourceUrl is not a valid address."))?;
        if !matches!(url.scheme(), "http" | "https") {
            return Err(Failure::bad_request(
                "sourceUrl must start with http:// or https://.",
            ));
        }
        if !url.username().is_empty() || url.password().is_some() {
            return Err(Failure::bad_request(
                "sourceUrl must not hold a user name or password.",
            ));
        }
        let host = url.host_str().unwrap_or_default();
        let port = url.port_or_known_default();
        let own = if url.scheme() == "https" { 443 } else { 80 };
        let allowed = self
            .0
            .iter()
            .any(|(name, only)| name == host && port == Some(only.unwrap_or(own)));
        if !allowed {
            return Err(Failure::new(
                Code::HostNotAllowed,
                "The file's host and port are not in GEOMETRY_ALLOWED_HOSTS.",
            ));
        }
        Ok(url)
    }

    /// Whether a name may lead to this address. The cloud's metadata services
    /// live on link-local addresses; a file never does, unless the
    /// administrator wrote that very address in the list.
    pub fn may_connect(&self, address: IpAddr) -> bool {
        let address = match address {
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(address, IpAddr::V4),
            v4 => v4,
        };
        let link_local = match address {
            IpAddr::V4(v4) => v4.is_link_local() || v4.is_unspecified() || v4.is_multicast(),
            IpAddr::V6(v6) => {
                v6.is_unicast_link_local()
                    || v6.is_unspecified()
                    || v6.is_multicast()
                    || v6 == std::net::Ipv6Addr::new(0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254)
            }
        };
        !link_local
            || self.0.iter().any(|(name, _)| match Host::parse(name) {
                Ok(Host::Ipv4(v4)) => IpAddr::V4(v4) == address,
                Ok(Host::Ipv6(v6)) => IpAddr::V6(v6) == address,
                _ => false,
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn only_the_whole_token_opens() {
        let token = Token::new(SECRET).unwrap();
        assert!(token.check(Some(&format!("Bearer {SECRET}"))).is_ok());
        assert!(token.check(Some(&format!("bearer {SECRET}"))).is_ok());
        for wrong in [
            None,
            Some(""),
            Some("Bearer"),
            Some("Bearer "),
            Some(SECRET),
            Some(&format!("Basic {SECRET}")[..]),
            Some(&format!("Bearer {SECRET}0")[..]),
            Some(&format!("Bearer {}", &SECRET[1..])[..]),
        ] {
            assert_eq!(
                token.check(wrong).unwrap_err().code,
                Code::Unauthorized,
                "{wrong:?}"
            );
        }
        assert!(Token::new("short").is_err());
        assert!(Token::new("").is_err());
    }

    #[test]
    fn only_listed_hosts_and_ports_are_opened() {
        let hosts = AllowedHosts::parse("api:1337, files.example.com,[::1]:9000").unwrap();
        for good in [
            "http://api:1337/x?token=1",
            "http://API:1337/x",
            "https://files.example.com/x",
            "http://files.example.com/x",
            "http://[::1]:9000/x",
        ] {
            assert!(hosts.check(good).is_ok(), "{good}");
        }
        for bad in [
            "http://api/x",
            "http://api:1338/x",
            "http://api.evil.com:1337/x",
            "http://files.example.com.evil.com/x",
            "http://files.example.com:8080/x",
            "http://evil.com/files.example.com",
            "http://evil.com#files.example.com",
            "http://evil.com\\@files.example.com/x",
            "http://127.0.0.1:1337/x",
            "http://2130706433:1337/x",
            "http://169.254.169.254/latest/meta-data",
        ] {
            assert_eq!(
                hosts.check(bad).unwrap_err().code,
                Code::HostNotAllowed,
                "{bad}"
            );
        }
        for bad in [
            "file:///etc/passwd",
            "ftp://api:1337/x",
            "api:1337",
            "",
            "http://api:x@api:1337/",
        ] {
            assert_eq!(
                hosts.check(bad).unwrap_err().code,
                Code::BadRequest,
                "{bad}"
            );
        }
    }

    #[test]
    fn an_odd_spelling_of_an_address_is_the_same_address() {
        let hosts = AllowedHosts::parse("127.0.0.1:80").unwrap();
        assert!(hosts.check("http://0x7f.1/x").is_ok());
        assert_eq!(
            hosts.check("https://127.0.0.1/x").unwrap_err().code,
            Code::HostNotAllowed
        );
    }

    #[test]
    fn the_list_itself_is_checked() {
        for wrong in [
            "",
            " , ",
            "http://api:1337",
            "api/path",
            "*.example.com",
            "a b",
        ] {
            assert!(AllowedHosts::parse(wrong).is_err(), "{wrong}");
        }
    }

    #[test]
    fn a_name_that_leads_to_the_metadata_service_is_not_followed() {
        let hosts = AllowedHosts::parse("files.example.com").unwrap();
        let may = |address: &str| hosts.may_connect(address.parse().unwrap());
        assert!(may("10.0.0.5") && may("203.0.113.9") && may("127.0.0.1"));
        assert!(!may("169.254.169.254") && !may("::ffff:169.254.169.254") && !may("fe80::1"));
        assert!(!may("fd00:ec2::254") && !may("0.0.0.0"));
        let named = AllowedHosts::parse("169.254.10.1:9000").unwrap();
        assert!(named.may_connect("169.254.10.1".parse().unwrap()));
    }
}
