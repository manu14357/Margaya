use crate::fetch;
use crate::multipart::{self, Part};
use crate::settings::Settings;
use crate::supervisor::{self, Order, Results};
use axum::Router;
use axum::body::{Body, to_bytes};
use axum::extract::{Request, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use axum::routing::{get, post};
use margaya_geometry_core::contract::{ConvertRequest, InterferenceRequest, Task};
use margaya_geometry_core::error::{Code, Failure, Outcome};
use margaya_geometry_core::limits::Lower;
use serde::de::DeserializeOwned;
use serde_json::json;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::sync::{Semaphore, oneshot};

/// Room for the longest list of pairs.
const MOST_BODY: usize = 4 * 1024 * 1024;
const BODY_TIME: Duration = Duration::from_secs(30);
/// Seconds a caller should wait before it asks a busy service again.
const WAIT: &str = "10";

struct App {
    settings: Settings,
    client: reqwest::Client,
    places: Arc<Semaphore>,
    kernel: String,
}

pub async fn run(settings: Settings) -> std::io::Result<()> {
    supervisor::sweep(&settings.work);
    let port = settings.port;
    // Both families when the machine has IPv6, IPv4 alone when it does not.
    let listener = match TcpListener::bind(SocketAddr::from((Ipv6Addr::UNSPECIFIED, port))).await {
        Ok(listener) => listener,
        Err(_) => TcpListener::bind(SocketAddr::from((Ipv4Addr::UNSPECIFIED, port))).await?,
    };
    let app = Arc::new(App {
        client: fetch::client(&settings.hosts).map_err(std::io::Error::other)?,
        places: Arc::new(Semaphore::new(settings.jobs)),
        kernel: margaya_geometry_kernel::kernel_name(),
        settings,
    });
    println!(
        "{}",
        json!({ "event": "started", "port": port, "version": env!("CARGO_PKG_VERSION"), "kernel": app.kernel })
    );
    let routes = Router::new()
        .route("/health", get(health))
        .route("/v1/convert", post(convert))
        .route("/v1/interference", post(interference))
        .fallback(async || refuse(&Failure::bad_request("There is no such address.")))
        .with_state(app);
    axum::serve(listener, routes)
        .with_graceful_shutdown(asked_to_stop())
        .await
}

async fn asked_to_stop() {
    use tokio::signal::unix::{SignalKind, signal};
    let Ok(mut stop) = signal(SignalKind::terminate()) else {
        return std::future::pending().await;
    };
    tokio::select! {
        _ = stop.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}

async fn health(State(app): State<Arc<App>>) -> Response {
    answer(
        StatusCode::OK,
        "application/json",
        json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION"), "kernel": app.kernel })
            .to_string(),
    )
}

async fn convert(State(app): State<Arc<App>>, request: Request) -> Response {
    let asked = async {
        let asked: ConvertRequest = body(&app, request).await?;
        Ok((
            asked.task()?,
            asked.source_url,
            asked.file_name,
            asked.limits,
        ))
    };
    match work(&app, asked.await).await {
        Err(failure) => refuse(&failure),
        Ok(results) => {
            let part = |name, kind, file, bytes| Part {
                name,
                kind,
                file,
                bytes,
            };
            let mut parts = vec![part("result", "application/json", false, results.result)];
            if let Some(bytes) = results.model {
                parts.push(part("model.glb", "model/gltf-binary", true, bytes));
            }
            if let Some(bytes) = results.picture {
                parts.push(part("thumbnail.png", "image/png", true, bytes));
            }
            let (kind, body) = multipart::write(&parts);
            answer(StatusCode::OK, &kind, body)
        }
    }
}

async fn interference(State(app): State<Arc<App>>, request: Request) -> Response {
    let asked = async {
        let asked: InterferenceRequest = body(&app, request).await?;
        Ok((
            asked.task()?,
            asked.source_url,
            asked.file_name,
            asked.limits,
        ))
    };
    match work(&app, asked.await).await {
        Err(failure) => refuse(&failure),
        Ok(results) => answer(StatusCode::OK, "application/json", results.result),
    }
}

/// Checks the token before it reads anything else of the request.
async fn body<T: DeserializeOwned>(app: &App, request: Request) -> Outcome<T> {
    let given = request.headers().get(header::AUTHORIZATION);
    app.settings
        .token
        .check(given.and_then(|value| value.to_str().ok()))?;
    let bytes = tokio::time::timeout(BODY_TIME, to_bytes(request.into_body(), MOST_BODY))
        .await
        .map_err(|_| Failure::bad_request("The request did not arrive in time."))?
        .map_err(|_| Failure::bad_request("The request is too large or was cut off."))?;
    serde_json::from_slice(&bytes).map_err(|error| {
        // Only the place: the text of the error can quote the request.
        Failure::bad_request(format!(
            "The request is not what this address expects, see line {} column {}.",
            error.line(),
            error.column()
        ))
    })
}

type Asked = (Task, String, String, Lower);

async fn work(app: &Arc<App>, asked: Outcome<Asked>) -> Outcome<Results> {
    let (task, address, file_name, lower) = asked?;
    let settings = &app.settings;
    let order = Order {
        address: settings.hosts.check(&address)?.into(),
        limits: settings.limits.lowered(&lower)?,
        threads: settings.threads,
        task,
        file_name,
    };
    let place = app.places.clone().try_acquire_owned().map_err(|_| {
        Failure::new(
            Code::Busy,
            "The service is busy with other files. Try again later.",
        )
    })?;
    // The job runs in a task of its own that also cleans up. When the caller
    // hangs up, `caller` is dropped, and the job stops.
    let (caller, mut hung_up) = oneshot::channel::<()>();
    let app = app.clone();
    let job = tokio::spawn(async move {
        let kind = match &order.task {
            Task::Convert { .. } => "convert",
            Task::Interference { .. } => "interference",
        };
        let start = Instant::now();
        let done = tokio::select! {
            done = supervisor::run(&app.client, &app.settings.work, order) => done,
            _ = &mut hung_up => Err(Failure::new(Code::Internal, "The caller hung up.")),
        };
        drop(place);
        // No address, no file name: both can be private.
        println!(
            "{}",
            json!({
                "event": "job",
                "kind": kind,
                "outcome": done.as_ref().err().map_or("ok", |failure| failure.code.as_str()),
                "bytes": done.as_ref().map(|results| results.length).ok(),
                "ms": start.elapsed().as_millis() as u64,
            })
        );
        done
    });
    let done = job.await.unwrap_or_else(|_| {
        Err(Failure::new(
            Code::Internal,
            "The job ended without an answer.",
        ))
    });
    drop(caller);
    done
}

fn answer(status: StatusCode, kind: &str, body: impl Into<Body>) -> Response {
    let mut response = Response::new(body.into());
    *response.status_mut() = status;
    let headers = response.headers_mut();
    if let Ok(kind) = HeaderValue::from_str(kind) {
        headers.insert(header::CONTENT_TYPE, kind);
    }
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn refuse(failure: &Failure) -> Response {
    let status =
        StatusCode::from_u16(failure.code.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let mut response = answer(
        status,
        "application/json",
        json!({ "code": failure.code.as_str(), "message": failure.message }).to_string(),
    );
    if failure.code == Code::Busy {
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from_static(WAIT));
    }
    response
}

/// For the container's health check, which has no other program to ask with.
pub fn ask_health() -> ExitCode {
    let port = std::env::var("GEOMETRY_PORT")
        .ok()
        .and_then(|port| port.parse().ok())
        .unwrap_or(8090);
    let ask = || -> std::io::Result<bool> {
        let mut stream = TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            Duration::from_secs(3),
        )?;
        stream.set_read_timeout(Some(Duration::from_secs(3)))?;
        stream.write_all(b"GET /health HTTP/1.0\r\nHost: localhost\r\n\r\n")?;
        let mut said = String::new();
        stream.read_to_string(&mut said)?;
        Ok(said.split(' ').nth(1) == Some("200"))
    };
    if ask().unwrap_or(false) {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
