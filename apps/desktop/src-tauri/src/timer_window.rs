//! The timer window (`#timer` in the launcher bundle): a small frameless
//! window that stays on top and shows what the person's timers run on, across
//! every signed-in server. A timer on a task (`GET /api/time-entry/running`)
//! can be stopped here; one on a work order operation is paused on the floor
//! screen, which asks for quantities, so it only opens.

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::error::{AppError, AppResult, ErrorKind};
use crate::search_window::{self, Answer};
use crate::state::AppState;
use crate::{api, i18n, tokens, today_window, windows, work_items};

pub const LABEL: &str = "timer";

const WIDTH: f64 = 340.0;
/// The window's height with one timer (or none), and for each further one.
const HEIGHT: f64 = 116.0;
const ROW: f64 = 64.0;
/// Timers shown at once.
const MAX_TIMERS: usize = 3;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Timer {
    pub server_id: String,
    pub server_label: String,
    pub workspace_id: String,
    /// The time entry.
    pub id: String,
    /// WEB-12 or WO-00002.
    pub number: Option<String>,
    pub title: String,
    /// The operation of a work order.
    pub detail: Option<String>,
    pub started_at: String,
    /// Stopped here (a task's timer), or only opened (an operation's).
    pub can_stop: bool,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TimersOutcome {
    pub timers: Vec<Timer>,
    pub unavailable: Vec<String>,
}

fn text(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

/// One workspace's running timers: the operations first, then the task's
/// timer unless it is the same entry (an operation's time is on its task).
pub fn read_timers(running: &Value, floor: Option<&Value>, blank: &Timer) -> Vec<Timer> {
    let mut timers: Vec<Timer> = floor
        .and_then(|floor| floor.get("running"))
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|card| {
            let (id, started_at) = work_items::own_timer(card)?;
            Some(Timer {
                id,
                number: text(card, "/order/number"),
                title: text(card, "/item/name").unwrap_or_default(),
                detail: text(card, "/name"),
                started_at,
                can_stop: false,
                path: work_items::operation_path(&blank.workspace_id, &text(card, "/id")?)?,
                ..blank.clone()
            })
        })
        .collect();
    let entry = running.get("entry").filter(|entry| entry.is_object());
    if let Some(timer) = entry.and_then(|entry| {
        let (task, project) = (text(entry, "/taskId")?, text(entry, "/projectId")?);
        let number = entry.get("taskNumber").and_then(Value::as_u64);
        Some(Timer {
            id: text(entry, "/id")?,
            number: text(entry, "/projectSlug")
                .zip(number)
                .map(|(slug, number)| format!("{}-{number}", slug.to_uppercase())),
            title: text(entry, "/taskTitle").unwrap_or_default(),
            detail: None,
            started_at: text(entry, "/startTime")?,
            can_stop: true,
            path: search_window::item_path("task", &task, &blank.workspace_id, Some(&project), None, None)?,
            ..blank.clone()
        })
    }) {
        if timers.iter().all(|other| other.id != timer.id) {
            timers.push(timer);
        }
    }
    timers
}

/// The newest timers first; at most what the window shows.
pub fn newest(mut timers: Vec<Timer>) -> Vec<Timer> {
    timers.sort_by(|a, b| b.started_at.cmp(&a.started_at));
    timers.truncate(MAX_TIMERS);
    timers
}

pub fn height_for(count: usize) -> f64 {
    HEIGHT + ROW * count.saturating_sub(1) as f64
}

fn blank<T>(answer: &Answer<T>) -> Timer {
    Timer {
        server_id: answer.server.id.clone(),
        server_label: answer.server.label.clone(),
        workspace_id: answer.workspace_id.clone(),
        id: String::new(),
        number: None,
        title: String::new(),
        detail: None,
        started_at: String::new(),
        can_stop: false,
        path: String::new(),
    }
}

#[tauri::command]
pub async fn timers(app: AppHandle, state: State<'_, AppState>) -> AppResult<TimersOutcome> {
    let (answers, unavailable) = search_window::each_workspace(
        &state,
        today_window::MAX_WORKSPACES,
        |client, server, token, workspace_id| async move {
            let query = [("workspaceId", workspace_id.as_str())];
            let running = work_items::ask(
                &client,
                &server,
                &token,
                &workspace_id,
                "timer",
                "/api/time-entry/running".to_string(),
                &query,
            );
            let floor = work_items::floor_mine(&client, &server, &token, &workspace_id);
            let (running, floor) = futures_util::future::join(running, floor).await;
            // The floor is an extra: when it fails, the task's timer still shows.
            Ok((running?.unwrap_or(Value::Null), floor.unwrap_or_default()))
        },
    )
    .await;
    let timers = newest(
        answers
            .iter()
            .flat_map(|answer| read_timers(&answer.value.0, answer.value.1.as_ref(), &blank(answer)))
            .collect(),
    );
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.set_size(tauri::LogicalSize::new(WIDTH, height_for(timers.len())));
    }
    Ok(TimersOutcome { timers, unavailable })
}

/// Stops a task's timer (the API checks task:update and whose it is).
#[tauri::command]
pub async fn timer_stop(state: State<'_, AppState>, server_id: String, id: String) -> AppResult<()> {
    let server = state.server(&server_id)?;
    let token = tokens::get(&server_id)
        .ok_or_else(|| AppError::new(ErrorKind::NotSignedIn, "not signed in"))?;
    let path = format!("/api/time-entry/{}/stop", api::segment(&id));
    api::post(&state.http, &server, &token, &path, &json!({})).await?;
    Ok(())
}

/// Opens what a timer runs on in its server's window; the timer stays.
#[tauri::command]
pub async fn timer_open(
    app: AppHandle,
    state: State<'_, AppState>,
    server_id: String,
    path: String,
) -> AppResult<()> {
    let server = state.server(&server_id)?;
    let url = windows::web_url_for_path(&server, &path)
        .ok_or_else(|| AppError::new(ErrorKind::InvalidUrl, "not a page of this server"))?;
    windows::open_server_window(&app, &server, windows::Target::InApp(url))
}

#[tauri::command]
pub fn close_timer(app: AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        hide(&app, &window);
    }
}

/// Hides the window; its page stops asking the servers until it shows again.
fn hide(app: &AppHandle, window: &tauri::WebviewWindow) {
    let _ = window.hide();
    let _ = app.emit_to(LABEL, "timer-hidden", ());
}

/// Shows the timer window, or hides it when it is visible. Safe to call from
/// any thread: the work itself runs through `windows::spawn_ui`.
pub fn toggle(app: &AppHandle) {
    windows::spawn_ui(app, |app| {
        if let Some(window) = app.get_webview_window(LABEL) {
            if window.is_visible().unwrap_or(false) {
                hide(app, &window);
            } else {
                let _ = window.show();
                let _ = window.set_focus();
                let _ = app.emit_to(LABEL, "timer-shown", ());
            }
            return;
        }
        if let Err(error) = create(app) {
            log::warn!("the timer window failed to open: {}", error.message);
        }
    });
}

fn create(app: &AppHandle) -> AppResult<()> {
    // Its place comes back through the window-state plugin (lib.rs).
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#timer".into()))
        .title(i18n::t("timer.title"))
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .background_color(windows::background(app))
        .center()
        .focused(true)
        .build()?;
    let _ = window.set_focus();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn origin() -> Timer {
        Timer {
            server_id: "s1".into(),
            server_label: "Work".into(),
            workspace_id: "w1".into(),
            id: String::new(),
            number: None,
            title: String::new(),
            detail: None,
            started_at: String::new(),
            can_stop: false,
            path: String::new(),
        }
    }

    fn entry(id: &str) -> Value {
        json!({ "entry": { "id": id, "taskId": "t1", "projectId": "p1", "projectSlug": "web",
            "taskNumber": 12, "taskTitle": "Fix the header", "startTime": "2026-12-24T09:00:00.000Z" } })
    }

    #[test]
    fn reads_a_tasks_timer() {
        let timers = read_timers(&entry("e1"), None, &origin());
        assert_eq!(timers.len(), 1);
        assert_eq!(timers[0].number.as_deref(), Some("WEB-12"));
        assert!(timers[0].can_stop);
        assert_eq!(timers[0].path, "/dashboard/workspace/w1/project/p1/task/t1");
        assert!(read_timers(&json!({ "entry": null }), None, &origin()).is_empty());
        assert!(read_timers(&Value::Null, None, &origin()).is_empty());
    }

    #[test]
    fn an_operations_timer_shows_once_and_only_opens() {
        let floor = json!({ "running": [{ "id": "o1", "name": "Assembly",
            "order": { "number": "WO-00041" }, "item": { "name": "Impeller" },
            "running": [{ "id": "e1", "mine": true, "startedAt": "2026-12-24T09:00:00.000Z" }] }] });
        let timers = read_timers(&entry("e1"), Some(&floor), &origin());
        assert_eq!(timers.len(), 1);
        assert_eq!(timers[0].number.as_deref(), Some("WO-00041"));
        assert!(!timers[0].can_stop);
        assert_eq!(timers[0].path, "/dashboard/workspace/w1/production/floor/operations/o1");
        // A second, separate timer is listed too.
        assert_eq!(read_timers(&entry("e2"), Some(&floor), &origin()).len(), 2);
    }

    #[test]
    fn grows_with_the_timers_it_shows() {
        assert_eq!(height_for(0), HEIGHT);
        assert_eq!(height_for(1), HEIGHT);
        assert_eq!(height_for(3), HEIGHT + 2.0 * ROW);
        let many = (0..5)
            .map(|n| Timer { started_at: format!("2026-12-24T0{n}:00:00.000Z"), ..origin() })
            .collect();
        let shown = newest(many);
        assert_eq!(shown.len(), MAX_TIMERS);
        assert!(shown[0].started_at > shown[1].started_at);
    }
}
