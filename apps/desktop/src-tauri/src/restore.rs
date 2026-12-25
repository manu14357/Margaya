//! "Pick up where you left off": the page each server window shows, and the
//! additional windows that are open, kept in preferences.json so they come
//! back after a restart. Only the path of a dashboard page is kept (ids, no
//! query, no title), and a server's entries go when it is signed out or
//! removed.

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use url::Url;

use crate::error::AppResult;
use crate::servers::{self, Server, WindowKind};
use crate::state::{lock, AppState};
use crate::{prefs, routing, windows};

/// How often open pages are noted. Nothing is written while they stay the same.
const EVERY: Duration = Duration::from_secs(15);
/// Additional windows brought back for one server.
const MAX_EXTRA: usize = 4;
const MAX_PATH: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPage {
    pub server_id: String,
    /// Below the server's web address: "/dashboard/workspace/…".
    pub path: String,
    /// An additional window, not the server's main one.
    #[serde(default)]
    pub extra: bool,
}

/// Servers whose additional windows came back (or had none) in this run.
/// Until then their saved list is kept as it was.
static RESTORED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

/// The part of a window's address worth keeping: a dashboard page of this
/// server's web UI, without its query and fragment.
pub fn page_path(server: &Server, url: &Url) -> Option<String> {
    if !routing::is_web_page(server, url) {
        return None;
    }
    let base = server.web()?.path().trim_end_matches('/').to_string();
    let path = url.path().strip_prefix(&base)?;
    let dashboard = path == "/dashboard" || path.starts_with("/dashboard/");
    (dashboard && path.len() <= MAX_PATH).then(|| path.to_string())
}

/// The saved list after a look at the open windows: an open main window
/// replaces its page, a closed one keeps it; the additional windows of a
/// server in `restored` are exactly the open ones.
pub fn merge(
    saved: &[OpenPage],
    open: Vec<OpenPage>,
    restored: &HashSet<String>,
) -> Vec<OpenPage> {
    let mut merged: Vec<OpenPage> = saved
        .iter()
        .filter(|page| {
            if page.extra {
                !restored.contains(&page.server_id)
            } else {
                !open.iter().any(|now| !now.extra && now.server_id == page.server_id)
            }
        })
        .cloned()
        .collect();
    let mut extras = std::collections::HashMap::<String, usize>::new();
    for page in open {
        if page.extra {
            let count = extras.entry(page.server_id.clone()).or_default();
            if !restored.contains(&page.server_id) || *count >= MAX_EXTRA {
                continue;
            }
            *count += 1;
        }
        merged.push(page);
    }
    merged.sort_by(|a, b| (&a.server_id, a.extra, &a.path).cmp(&(&b.server_id, b.extra, &b.path)));
    merged
}

/// Notes the pages open now. Reads window addresses, so never call it on the
/// main thread.
pub fn snapshot(app: &AppHandle) {
    let saved = prefs::get(app);
    if !saved.restore_windows {
        return;
    }
    let state = app.state::<AppState>();
    let open = app
        .webview_windows()
        .into_iter()
        .filter_map(|(label, window)| {
            let kind = servers::parse_window_label(&label)?;
            let extra = match kind {
                WindowKind::Primary(_) => false,
                WindowKind::Secondary(..) => true,
                WindowKind::Popup(..) => return None,
            };
            // Signed out: nothing about the server is kept, even while its
            // window is still open.
            state.session(kind.server_id())?;
            let server = state.server(kind.server_id()).ok()?;
            let path = page_path(&server, &window.url().ok()?)?;
            Some(OpenPage { server_id: server.id, path, extra })
        })
        .collect();
    let pages = merge(&saved.open_pages, open, &lock(&RESTORED));
    if pages != saved.open_pages {
        if let Err(error) = prefs::update(app, |prefs| prefs.open_pages = pages) {
            log::warn!("could not note the open pages: {}", error.message);
        }
    }
}

/// Starts noting the open pages. Call once in setup.
pub fn init(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(EVERY).await;
            let app = app.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || snapshot(&app)).await;
        }
    });
}

fn pages_of(app: &AppHandle, server: &Server, extra: bool) -> Vec<Url> {
    let prefs = prefs::get(app);
    if !prefs.restore_windows {
        return Vec::new();
    }
    prefs
        .open_pages
        .iter()
        .filter(|page| page.server_id == server.id && page.extra == extra)
        .filter_map(|page| windows::web_url_for_path(server, &page.path))
        .collect()
}

/// The page a server's main window showed last.
pub fn last_page(app: &AppHandle, server: &Server) -> Option<Url> {
    pages_of(app, server, false).into_iter().next()
}

/// Brings back a server's additional windows, once in a run, after its main
/// window opened.
pub fn open_extra_windows(app: &AppHandle, server: &Server) {
    if !lock(&RESTORED).insert(server.id.clone()) {
        return;
    }
    for url in pages_of(app, server, true).into_iter().take(MAX_EXTRA) {
        if let Err(error) = windows::open_additional_window(app, server, url) {
            log::warn!("could not bring back a window: {}", error.message);
        }
    }
}

/// Forgets a server's pages (it signed out or was removed).
pub fn forget_server(app: &AppHandle, server_id: &str) {
    let forgotten = prefs::update(app, |prefs| {
        prefs.open_pages.retain(|page| page.server_id != server_id);
    });
    if let Err(error) = forgotten {
        log::warn!("could not forget a server's open pages: {}", error.message);
    }
}

#[tauri::command]
pub async fn set_restore_windows(app: AppHandle, enabled: bool) -> AppResult<()> {
    prefs::update(&app, |prefs| {
        prefs.restore_windows = enabled;
        if !enabled {
            prefs.open_pages.clear();
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(web: &str) -> Server {
        serde_json::from_value(serde_json::json!({
            "id": "11111111-1111-4111-8111-111111111111", "label": "Work",
            "webUrl": web, "apiUrl": web, "serverVersion": null, "addedAt": 0, "lastUsedAt": null
        }))
        .unwrap()
    }

    fn page(server: &str, path: &str, extra: bool) -> OpenPage {
        OpenPage { server_id: server.into(), path: path.into(), extra }
    }

    #[test]
    fn keeps_only_the_path_of_a_dashboard_page() {
        let at = |web: &str, url: &str| page_path(&server(web), &Url::parse(url).unwrap());
        let web = "https://m.example.com";
        assert_eq!(
            at(web, "https://m.example.com/dashboard/workspace/w1/inbox?q=secret#x").as_deref(),
            Some("/dashboard/workspace/w1/inbox")
        );
        assert_eq!(at(web, "https://m.example.com/auth/sign-in"), None);
        assert_eq!(at(web, "https://m.example.com/dashboards"), None);
        assert_eq!(at(web, "https://other.example.com/dashboard"), None);
        // A web UI below a path: the path comes back without it.
        assert_eq!(
            at("https://example.com/margaya", "https://example.com/margaya/dashboard").as_deref(),
            Some("/dashboard")
        );
    }

    #[test]
    fn merges_open_windows_into_what_was_saved() {
        let saved = vec![page("a", "/dashboard/1", false), page("a", "/dashboard/x", true), page("b", "/dashboard/2", false)];
        // Only b's window is open, nothing was brought back yet.
        let first = merge(&saved, vec![page("b", "/dashboard/3", false)], &HashSet::new());
        assert_eq!(first, [page("a", "/dashboard/1", false), page("a", "/dashboard/x", true), page("b", "/dashboard/3", false)]);
        // Once a's windows came back, a closed one is forgotten.
        let restored = HashSet::from(["a".to_string()]);
        let second = merge(&first, vec![page("a", "/dashboard/9", false)], &restored);
        assert_eq!(second, [page("a", "/dashboard/9", false), page("b", "/dashboard/3", false)]);
        // Never more than a few additional windows.
        let many = (0..9).map(|n| page("a", &format!("/dashboard/{n}"), true)).collect();
        assert_eq!(merge(&[], many, &restored).len(), MAX_EXTRA);
    }
}
