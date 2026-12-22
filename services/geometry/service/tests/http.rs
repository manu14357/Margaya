//! Runs the real program and talks to it over HTTP, with a small file host
//! that serves files made by these tests.

use margaya_geometry_kernel::write_sample;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread::sleep;
use std::time::{Duration, Instant};

const TOKEN: &str = "a-token-for-the-tests-0123456789abcdef";

/// How the file host answers for a path.
#[derive(Clone)]
enum Reply {
    File(Arc<Vec<u8>>),
    /// The same without saying how long it is.
    Unsized(Arc<Vec<u8>>),
    Redirect(String),
    /// Says nothing at all.
    Silent,
}

type Replies = Arc<Mutex<HashMap<String, Reply>>>;

struct Stand {
    service: Child,
    address: SocketAddr,
    host: SocketAddr,
    replies: Replies,
    work: tempfile::TempDir,
}

impl Drop for Stand {
    fn drop(&mut self) {
        let _ = self.service.kill();
        let _ = self.service.wait();
    }
}

struct Answer {
    status: u16,
    headers: String,
    body: Vec<u8>,
}

impl Answer {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }

    fn code(&self) -> String {
        format!("{} {}", self.status, self.json()["code"].as_str().unwrap())
    }

    /// The parts of a multipart answer by name.
    fn parts(&self) -> HashMap<String, Vec<u8>> {
        let boundary = self.headers.split("boundary=").nth(1).unwrap();
        let mark = format!("--{}", boundary.lines().next().unwrap().trim());
        let mut out = HashMap::new();
        let mut rest = &self.body[mark.len()..];
        while !rest.starts_with(b"--") {
            let head = find(rest, b"\r\n\r\n").unwrap();
            let text = String::from_utf8_lossy(&rest[..head]).into_owned();
            let name = text
                .split("name=\"")
                .nth(1)
                .unwrap()
                .split('"')
                .next()
                .unwrap();
            let end = find(rest, format!("\r\n{mark}").as_bytes()).unwrap();
            out.insert(name.to_owned(), rest[head + 4..end].to_vec());
            rest = &rest[end + 2 + mark.len()..];
        }
        out
    }
}

fn find(bytes: &[u8], what: &[u8]) -> Option<usize> {
    bytes.windows(what.len()).position(|window| window == what)
}

fn file_host(replies: Replies) -> SocketAddr {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let replies = replies.clone();
            std::thread::spawn(move || reply(stream, &replies));
        }
    });
    address
}

fn reply(mut stream: TcpStream, replies: &Replies) {
    let mut request = [0u8; 4096];
    let length = stream.read(&mut request).unwrap_or(0);
    let text = String::from_utf8_lossy(&request[..length]).into_owned();
    let path = text.split(' ').nth(1).unwrap_or("/").to_owned();
    let found = replies.lock().unwrap().get(&path).cloned();
    let head =
        |line: &str, more: &str| format!("HTTP/1.1 {line}\r\nConnection: close\r\n{more}\r\n");
    let _ = match found {
        None => stream.write_all(head("404 Not Found", "Content-Length: 0\r\n").as_bytes()),
        Some(Reply::Redirect(to)) => stream.write_all(
            head(
                "302 Found",
                &format!("Location: {to}\r\nContent-Length: 0\r\n"),
            )
            .as_bytes(),
        ),
        Some(Reply::File(bytes)) => stream
            .write_all(head("200 OK", &format!("Content-Length: {}\r\n", bytes.len())).as_bytes())
            .and_then(|()| stream.write_all(&bytes)),
        Some(Reply::Unsized(bytes)) => stream
            .write_all(head("200 OK", "").as_bytes())
            .and_then(|()| stream.write_all(&bytes)),
        Some(Reply::Silent) => {
            sleep(Duration::from_secs(60));
            Ok(())
        }
    };
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

impl Stand {
    fn new() -> Stand {
        Stand::with(&[])
    }

    fn with(more: &[(&str, &str)]) -> Stand {
        let replies = Replies::default();
        let host = file_host(replies.clone());
        let port = free_port();
        let work = tempfile::tempdir().unwrap();
        let mut command = Command::new(env!("CARGO_BIN_EXE_margaya-geometry"));
        command
            .env("GEOMETRY_SERVICE_TOKEN", TOKEN)
            .env("GEOMETRY_ALLOWED_HOSTS", host.to_string())
            .env("GEOMETRY_PORT", port.to_string())
            .env("GEOMETRY_JOB_THREADS", "2")
            .env("GEOMETRY_WORK_DIR", work.path())
            .stdout(Stdio::null());
        for (name, value) in more {
            command.env(name, value);
        }
        let stand = Stand {
            service: command.spawn().unwrap(),
            address: SocketAddr::from(([127, 0, 0, 1], port)),
            host,
            replies,
            work,
        };
        let start = Instant::now();
        while TcpStream::connect(stand.address).is_err() {
            assert!(
                start.elapsed() < Duration::from_secs(20),
                "the service did not start"
            );
            sleep(Duration::from_millis(50));
        }
        stand
    }

    fn serve(&self, path: &str, reply: Reply) -> String {
        self.replies.lock().unwrap().insert(path.to_owned(), reply);
        format!("http://{}{path}", self.host)
    }

    fn file(&self, path: &str, bytes: Vec<u8>) -> String {
        self.serve(path, Reply::File(Arc::new(bytes)))
    }

    fn sample(&self, name: &str) -> String {
        self.file(&format!("/{name}.step"), sample(name))
    }

    fn open(&self, method: &str, path: &str, token: Option<&str>, body: &str) -> TcpStream {
        let mut stream = TcpStream::connect(self.address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(120)))
            .unwrap();
        let token = token.map(|token| format!("Authorization: Bearer {token}\r\n"));
        let request = format!(
            "{method} {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n{}Content-Length: {}\r\n\r\n{body}",
            token.unwrap_or_default(),
            body.len()
        );
        stream.write_all(request.as_bytes()).unwrap();
        stream
    }

    fn ask(&self, method: &str, path: &str, token: Option<&str>, body: &str) -> Answer {
        let mut bytes = Vec::new();
        self.open(method, path, token, body)
            .read_to_end(&mut bytes)
            .unwrap();
        let head = find(&bytes, b"\r\n\r\n").unwrap();
        let headers = String::from_utf8_lossy(&bytes[..head]).into_owned();
        Answer {
            status: headers.split(' ').nth(1).unwrap().parse().unwrap(),
            headers,
            body: bytes[head + 4..].to_vec(),
        }
    }

    fn convert(&self, address: &str, more: Value) -> Answer {
        self.ask("POST", "/v1/convert", Some(TOKEN), &order(address, more))
    }

    /// The service answers, and nothing of any job is left on the disk.
    fn assert_clean(&self) {
        assert_eq!(self.ask("GET", "/health", None, "").status, 200);
        let left: Vec<PathBuf> = std::fs::read_dir(self.work.path())
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert!(left.is_empty(), "{left:?}");
    }

    /// The process of the running job.
    fn job(&self) -> Option<i32> {
        let id = self.service.id();
        let children = std::fs::read_dir(format!("/proc/{id}/task"))
            .ok()?
            .flatten()
            .find_map(|task| {
                let list = std::fs::read_to_string(task.path().join("children")).ok()?;
                list.split_whitespace().next().map(str::to_owned)
            })?;
        children.parse().ok()
    }

    fn wait_for_job(&self) -> i32 {
        let start = Instant::now();
        loop {
            if let Some(job) = self.job() {
                return job;
            }
            assert!(start.elapsed() < Duration::from_secs(20), "no job started");
            sleep(Duration::from_millis(10));
        }
    }
}

fn order(address: &str, more: Value) -> String {
    let mut order = json!({ "sourceUrl": address, "fileName": "model.step", "outputs": ["tree"] });
    for (name, value) in more.as_object().unwrap() {
        order[name] = value.clone();
    }
    order.to_string()
}

fn sample(name: &str) -> Vec<u8> {
    static MADE: Mutex<()> = Mutex::new(());
    let _one = MADE.lock();
    let path: PathBuf =
        Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("{name}-{}", std::process::id()));
    if !path.exists() {
        write_sample(name, &path).unwrap();
    }
    std::fs::read(path).unwrap()
}

/// A closed text STL box, ten millimetres on each side.
fn stl_box() -> Vec<u8> {
    let corner = |at: usize| [at & 1, at >> 1 & 1, at >> 2 & 1].map(|bit| bit * 10);
    let faces = [
        [0, 2, 3],
        [0, 3, 1],
        [4, 5, 7],
        [4, 7, 6],
        [0, 1, 5],
        [0, 5, 4],
        [2, 6, 7],
        [2, 7, 3],
        [0, 4, 6],
        [0, 6, 2],
        [1, 3, 7],
        [1, 7, 5],
    ];
    let mut text = String::from("solid Cube\n");
    for face in faces {
        text += "facet normal 0 0 0\nouter loop\n";
        for at in face {
            let [x, y, z] = corner(at);
            text += &format!("vertex {x} {y} {z}\n");
        }
        text += "endloop\nendfacet\n";
    }
    (text + "endsolid Cube\n").into_bytes()
}

#[test]
fn a_step_assembly_gives_all_outputs() {
    let stand = Stand::new();
    let address = stand.sample("bracket");
    let answer = stand.convert(
        &address,
        json!({ "outputs": ["glb", "tree", "thumbnail", "pmi", "mass"], "densityKgPerM3": 7850 }),
    );
    assert_eq!(
        answer.status,
        200,
        "{}",
        String::from_utf8_lossy(&answer.body)
    );
    assert!(
        answer
            .headers
            .contains("content-type: multipart/form-data; boundary=")
    );
    let parts = answer.parts();
    let result: Value = serde_json::from_slice(&parts["result"]).unwrap();
    assert_eq!(result["format"], "step");
    assert_eq!(
        (&result["unit"], &result["partCount"]),
        (&json!("mm"), &json!(6))
    );
    assert_eq!(result["tree"]["name"], "Bracket assembly");
    assert_eq!(result["pmi"], json!([]));
    assert_eq!(result["warnings"], json!([]));
    let kilograms = result["mass"]["massKg"].as_f64().unwrap();
    assert!((kilograms - 0.581_258).abs() < 1e-5, "{kilograms}");
    assert_eq!(&parts["model.glb"][..4], b"glTF");
    assert_eq!(&parts["thumbnail.png"][1..4], b"PNG");
    stand.assert_clean();
}

#[test]
fn only_the_outputs_asked_for_are_made() {
    let stand = Stand::new();
    let address = stand.file("/cube", stl_box());
    let answer = stand.convert(
        &address,
        json!({ "outputs": ["mass"], "densityKgPerM3": 1000 }),
    );
    let parts = answer.parts();
    assert_eq!(parts.len(), 1);
    let result: Value = serde_json::from_slice(&parts["result"]).unwrap();
    assert_eq!(result["format"], "stl");
    assert_eq!(result["tree"], Value::Null);
    assert_eq!(result["mass"]["volumeMm3"], json!(1000.0));
    assert_eq!(result["mass"]["massKg"], json!(0.001));
    assert_eq!(result["warnings"][0]["code"], "unit_assumed");
}

#[test]
fn overlaps_are_answered_with_the_ids_of_the_tree() {
    let stand = Stand::new();
    let address = stand.sample("overlap");
    let tree = stand.convert(&address, json!({})).parts();
    let tree: Value = serde_json::from_slice(&tree["result"]).unwrap();
    let blocks = &tree["tree"]["children"];
    let body = json!({ "sourceUrl": address }).to_string();
    let answer = stand.ask("POST", "/v1/interference", Some(TOKEN), &body);
    assert_eq!(
        answer.status,
        200,
        "{}",
        String::from_utf8_lossy(&answer.body)
    );
    let found = answer.json();
    assert_eq!(found["contacts"].as_array().unwrap().len(), 1);
    let contact = &found["contacts"][0];
    assert_eq!(
        (&contact["a"], &contact["b"]),
        (&blocks[0]["id"], &blocks[1]["id"])
    );
    assert_eq!(contact["depthMm"], json!(2.0));
    assert_eq!(found["truncated"], false);
    let body = json!({ "sourceUrl": address, "pairs": [["p_1", "p_2"]] }).to_string();
    let answer = stand.ask("POST", "/v1/interference", Some(TOKEN), &body);
    assert_eq!(answer.code(), "400 bad_request");
    stand.assert_clean();
}

#[test]
fn a_wrong_token_or_request_reaches_nothing() {
    let stand = Stand::new();
    let address = stand.file("/cube", stl_box());
    let body = order(&address, json!({}));
    for token in [None, Some("wrong"), Some(&TOKEN[1..])] {
        for path in ["/v1/convert", "/v1/interference"] {
            assert_eq!(
                stand.ask("POST", path, token, &body).code(),
                "401 unauthorized"
            );
        }
    }
    let code = |body: &str| stand.ask("POST", "/v1/convert", Some(TOKEN), body).code();
    assert_eq!(code("{"), "400 bad_request");
    assert_eq!(
        code(&order(&address, json!({ "outputs": [] }))),
        "400 bad_request"
    );
    assert_eq!(
        code(&order(&address, json!({ "other": 1 }))),
        "400 bad_request"
    );
    assert_eq!(
        code(&order(&address, json!({ "limits": { "maxParts": 0 } }))),
        "400 bad_request"
    );
    let secret = order(
        "http://evil.example/secret-path",
        json!({ "outputs": ["secret-output"] }),
    );
    let answer = stand.ask("POST", "/v1/convert", Some(TOKEN), &secret);
    assert!(!String::from_utf8_lossy(&answer.body).contains("secret"));
}

#[test]
fn only_the_named_host_is_asked() {
    let stand = Stand::new();
    let port = stand.host.port();
    for address in [
        "http://evil.example/x".to_owned(),
        format!("http://localhost:{port}/x"),
        "http://127.0.0.1:1/x".to_owned(),
        "http://169.254.169.254/latest/meta-data".to_owned(),
    ] {
        assert_eq!(
            stand.convert(&address, json!({})).code(),
            "400 host_not_allowed",
            "{address}"
        );
    }
    assert_eq!(
        stand.convert("file:///etc/passwd", json!({})).code(),
        "400 bad_request"
    );
    // An allowed host cannot send the service somewhere else.
    let other = file_host(Arc::new(Mutex::new(HashMap::from([(
        "/cube".to_owned(),
        Reply::File(Arc::new(stl_box())),
    )]))));
    let address = stand.serve("/away", Reply::Redirect(format!("http://{other}/cube")));
    assert_eq!(
        stand.convert(&address, json!({})).code(),
        "422 source_unavailable"
    );
    let missing = format!("http://{}/signature=secret", stand.host);
    let answer = stand.convert(&missing, json!({}));
    assert_eq!(answer.code(), "422 source_unavailable");
    assert!(!String::from_utf8_lossy(&answer.body).contains("secret"));
    stand.assert_clean();
}

#[test]
fn files_that_are_too_large_or_unknown_are_refused() {
    let stand = Stand::with(&[("GEOMETRY_MAX_FILE_MB", "1")]);
    let large = Arc::new(vec![b' '; 2 * 1024 * 1024]);
    let address = stand.serve("/announced", Reply::File(large.clone()));
    assert_eq!(
        stand.convert(&address, json!({})).code(),
        "413 file_too_large"
    );
    let address = stand.serve("/quiet", Reply::Unsized(large));
    assert_eq!(
        stand.convert(&address, json!({})).code(),
        "413 file_too_large"
    );
    let small = stand.file("/cube", stl_box());
    let limit = json!({ "limits": { "maxBytes": 100 } });
    assert_eq!(stand.convert(&small, limit).code(), "413 file_too_large");
    let limit = json!({ "limits": { "maxTriangles": 11 } });
    assert_eq!(
        stand.convert(&small, limit).code(),
        "413 too_many_triangles"
    );
    let address = stand.file("/text", b"This is a letter, not a model.".to_vec());
    assert_eq!(
        stand.convert(&address, json!({})).code(),
        "415 unknown_format"
    );
    let address = stand.file("/empty", Vec::new());
    assert_eq!(stand.convert(&address, json!({})).code(), "422 empty");
    let address = stand.file("/damaged", sample("bracket")[..3000].to_vec());
    assert_eq!(stand.convert(&address, json!({})).code(), "422 unreadable");
    stand.assert_clean();
}

#[test]
fn a_job_that_hangs_is_ended_in_time() {
    let stand = Stand::new();
    let limit = json!({ "limits": { "maxSeconds": 1 } });
    let start = Instant::now();
    let slow_host = stand.serve("/silent", Reply::Silent);
    assert_eq!(
        stand.convert(&slow_host, limit.clone()).code(),
        "504 time_limit"
    );
    let heavy = stand.sample("sieve");
    let start_heavy = Instant::now();
    assert_eq!(stand.convert(&heavy, limit).code(), "504 time_limit");
    assert!(
        start_heavy.elapsed() < Duration::from_secs(5),
        "{:?}",
        start.elapsed()
    );
    assert_eq!(stand.job(), None);
    stand.assert_clean();
}

#[test]
fn a_crash_ends_one_job_and_not_the_service() {
    let stand = Stand::new();
    let heavy = stand.sample("sieve");
    std::thread::scope(|scope| {
        let answer = scope.spawn(|| stand.convert(&heavy, json!({})));
        let job = stand.wait_for_job();
        // What a fault in the CAD kernel does.
        assert_eq!(unsafe { libc::kill(job, libc::SIGSEGV) }, 0);
        assert_eq!(answer.join().unwrap().code(), "422 crashed");
    });
    stand.assert_clean();
    let cube = stand.file("/cube", stl_box());
    assert_eq!(stand.convert(&cube, json!({})).status, 200);
}

#[test]
fn a_job_cannot_take_all_the_memory() {
    let stand = Stand::new();
    let heavy = stand.sample("sieve");
    let answer = stand.convert(&heavy, json!({ "limits": { "maxMemoryMb": 90 } }));
    assert_eq!(answer.code(), "413 memory_limit");
    stand.assert_clean();
}

#[test]
fn a_busy_service_says_so_and_a_caller_that_leaves_frees_it() {
    let stand = Stand::new();
    let heavy = stand.sample("sieve");
    let cube = stand.file("/cube", stl_box());
    let waiting = stand.open(
        "POST",
        "/v1/convert",
        Some(TOKEN),
        &order(&heavy, json!({})),
    );
    stand.wait_for_job();
    let answer = stand.convert(&cube, json!({}));
    assert_eq!(answer.code(), "429 busy");
    assert!(answer.headers.contains("retry-after: "));
    drop(waiting);
    let start = Instant::now();
    while stand.convert(&cube, json!({})).status != 200 {
        assert!(
            start.elapsed() < Duration::from_secs(10),
            "the job went on without its caller"
        );
        sleep(Duration::from_millis(50));
    }
    stand.assert_clean();
}

#[test]
fn a_job_has_no_network_and_no_token() {
    let stand = Stand::new();
    let heavy = stand.sample("sieve");
    std::thread::scope(|scope| {
        let answer =
            scope.spawn(|| stand.convert(&heavy, json!({ "limits": { "maxSeconds": 3 } })));
        let job = stand.wait_for_job();
        let read = |file: &str| std::fs::read_to_string(format!("/proc/{job}/{file}")).unwrap();
        // The job locks itself down after it has started, which takes longer on
        // a busy computer. If it never does, it ends and the read fails.
        while !read("status").contains("NoNewPrivs:\t1") {
            sleep(Duration::from_millis(10));
        }
        assert!(!read("environ").contains(TOKEN));
        // 2: a filter on system calls is on.
        assert!(read("status").contains("Seccomp:\t2"), "{}", read("status"));
        answer.join().unwrap();
    });
}

#[test]
fn the_service_does_not_start_without_a_token_or_hosts() {
    for (token, hosts) in [("", "api:1337"), ("short", "api:1337"), (TOKEN, "")] {
        let ended = Command::new(env!("CARGO_BIN_EXE_margaya-geometry"))
            .env("GEOMETRY_SERVICE_TOKEN", token)
            .env("GEOMETRY_ALLOWED_HOSTS", hosts)
            .output()
            .unwrap();
        assert_eq!(ended.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&ended.stderr).contains("GEOMETRY_"));
    }
}
