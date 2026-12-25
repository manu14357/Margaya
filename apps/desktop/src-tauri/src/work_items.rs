//! The person's own work in the manufacturing modules, for the Today window:
//! work order operations assigned to them or with their timer on
//! (`GET /api/production/{workspace}/floor/mine`), open service jobs
//! (`GET /api/service/{workspace}/jobs`) and open maintenance orders
//! (`GET /api/maintenance/workspace/{workspace}/orders`).
//!
//! The API decides what each person may see. A module that is switched off,
//! a role without it, or an older server answers 403 or 404: that is no
//! error, and it isn't asked again for a while.

use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Local, NaiveDate};
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::search_window::{self, Answer};
use crate::servers::Server;
use crate::state::{lock, AppState};
use crate::{api, today_window};

/// Entries shown in all, and asked of each list.
const MAX_ITEMS: usize = 20;
const PER_LIST: &str = "20";
/// How long a module that refused isn't asked again.
const REFUSED_FOR: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum WorkKind {
    Operation,
    ServiceJob,
    MaintenanceOrder,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkItem {
    pub server_id: String,
    pub server_label: String,
    pub workspace_id: String,
    pub workspace_name: String,
    pub id: String,
    pub kind: WorkKind,
    /// The task behind a job or order, so one that is due today isn't
    /// listed twice.
    pub task_id: Option<String>,
    /// WO-00002, SJ-00003, MO-0007.
    pub number: String,
    pub title: String,
    /// The operation of a work order.
    pub detail: Option<String>,
    /// The work center, customer or machine.
    pub place: Option<String>,
    pub due_date: Option<String>,
    pub late: bool,
    /// Since when the person's own timer runs on it.
    pub running_since: Option<String>,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkOutcome {
    pub items: Vec<WorkItem>,
}

fn text(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

fn list<'a>(value: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    value.get(key).and_then(Value::as_array).into_iter().flatten()
}

/// The calendar day of an API date: "2026-12-22", or a time in the person's
/// own zone.
pub fn day_of(date: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(date, "%Y-%m-%d").ok().or_else(|| {
        DateTime::parse_from_rfc3339(date)
            .ok()
            .map(|time| time.with_timezone(&Local).date_naive())
    })
}

/// One workspace's answers, before the server's own fields are added.
#[derive(Debug, Default, Clone)]
pub struct Lists {
    pub floor: Option<Value>,
    pub jobs: Option<Value>,
    pub orders: Option<Value>,
}

/// When the caller's own timer started on a floor card.
pub fn own_timer(card: &Value) -> Option<(String, String)> {
    list(card, "running")
        .find(|timer| timer.get("mine").and_then(Value::as_bool) == Some(true))
        .and_then(|timer| Some((text(timer, "/id")?, text(timer, "/startedAt")?)))
}

/// The page of a floor operation, below the workspace.
pub fn operation_path(workspace_id: &str, operation_id: &str) -> Option<String> {
    search_window::record_path(
        workspace_id,
        &format!("production/floor/operations/{operation_id}"),
    )
}

pub fn read_lists(lists: &Lists, today: NaiveDate, blank: &WorkItem) -> Vec<WorkItem> {
    let past = |date: &Option<String>| {
        date.as_deref().and_then(day_of).is_some_and(|day| day < today)
    };
    let workspace = blank.workspace_id.as_str();
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    if let Some(floor) = &lists.floor {
        for card in list(floor, "running").chain(list(floor, "assigned")) {
            let Some(id) = text(card, "/id").filter(|id| seen.insert(id.clone())) else {
                continue;
            };
            let Some(path) = operation_path(workspace, &id) else { continue };
            items.push(WorkItem {
                kind: WorkKind::Operation,
                number: text(card, "/order/number").unwrap_or_default(),
                title: [text(card, "/item/number"), text(card, "/item/name")]
                    .into_iter()
                    .flatten()
                    .collect::<Vec<_>>()
                    .join(" "),
                detail: text(card, "/name"),
                place: text(card, "/workCenter/name").or_else(|| text(card, "/workCenterText")),
                due_date: text(card, "/order/dueDate"),
                late: card.pointer("/order/late").and_then(Value::as_bool) == Some(true),
                running_since: own_timer(card).map(|(_, since)| since),
                path,
                id,
                ..blank.clone()
            });
        }
    }
    for job in lists.jobs.iter().flat_map(|value| list(value, "jobs")) {
        let Some(id) = text(job, "/id") else { continue };
        let Some(path) = search_window::record_path(workspace, &format!("service/jobs/{id}")) else {
            continue;
        };
        items.push(WorkItem {
            kind: WorkKind::ServiceJob,
            task_id: text(job, "/taskId"),
            number: text(job, "/number").unwrap_or_default(),
            title: text(job, "/title").unwrap_or_default(),
            place: text(job, "/customer/name"),
            due_date: text(job, "/dueDate"),
            late: job.get("overdue").and_then(Value::as_bool) == Some(true),
            path,
            id,
            ..blank.clone()
        });
    }
    for order in lists.orders.iter().flat_map(|value| list(value, "items")) {
        let Some(id) = text(order, "/id") else { continue };
        let Some(path) = search_window::record_path(workspace, &format!("maintenance/orders/{id}"))
        else {
            continue;
        };
        let due_date = text(order, "/task/dueDate");
        items.push(WorkItem {
            kind: WorkKind::MaintenanceOrder,
            task_id: text(order, "/task/id"),
            number: text(order, "/number").unwrap_or_default(),
            title: text(order, "/task/title").unwrap_or_default(),
            place: text(order, "/workCenter/name").or_else(|| text(order, "/asset/name")),
            late: past(&due_date),
            due_date,
            path,
            id,
            ..blank.clone()
        });
    }
    items
}

/// Running first, then late, then by due day (none last), then number.
pub fn sort_and_cap(mut items: Vec<WorkItem>, cap: usize) -> Vec<WorkItem> {
    let due = |item: &WorkItem| {
        item.due_date
            .as_deref()
            .and_then(day_of)
            .unwrap_or(NaiveDate::MAX)
    };
    items.sort_by(|a, b| {
        (a.running_since.is_none(), !a.late, due(a), &a.number)
            .cmp(&(b.running_since.is_none(), !b.late, due(b), &b.number))
    });
    items.truncate(cap);
    items
}

/// Modules that refused lately: (server, workspace, list).
type Refused = HashMap<(String, String, &'static str), Instant>;
static REFUSED: LazyLock<Mutex<Refused>> = LazyLock::new(Mutex::default);

/// The module is off, the role lacks it, or the server is older than it.
pub fn is_refusal(error: &AppError) -> bool {
    error.message.contains("403") || error.message.contains("404")
}

/// Forgets what a server refused (another account may see more).
pub fn forget_server(server_id: &str) {
    lock(&REFUSED).retain(|(server, _, _), _| server != server_id);
}

/// One list of one workspace: None when the module refused (now or in the
/// last minutes).
pub async fn ask(
    client: &reqwest::Client,
    server: &Server,
    token: &str,
    workspace_id: &str,
    name: &'static str,
    path: String,
    query: &[(&str, &str)],
) -> AppResult<Option<Value>> {
    let key = (server.id.clone(), workspace_id.to_string(), name);
    if lock(&REFUSED).get(&key).is_some_and(|at| at.elapsed() < REFUSED_FOR) {
        return Ok(None);
    }
    match api::get_query(client, server, token, &path, query).await {
        Ok(value) => Ok(Some(value)),
        Err(error) if is_refusal(&error) => {
            lock(&REFUSED).insert(key, Instant::now());
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

/// The caller's floor work in a workspace, also read by the timer window.
pub async fn floor_mine(
    client: &reqwest::Client,
    server: &Server,
    token: &str,
    workspace_id: &str,
) -> AppResult<Option<Value>> {
    let path = format!("/api/production/{}/floor/mine", api::segment(workspace_id));
    ask(client, server, token, workspace_id, "floor", path, &[]).await
}

async fn workspace_lists(
    client: reqwest::Client,
    server: Server,
    token: String,
    workspace_id: String,
) -> AppResult<Lists> {
    let (client, server, token, id) = (&client, &server, token.as_str(), workspace_id.as_str());
    let part = api::segment(id);
    let jobs_query = [
        ("status", "active"),
        ("personId", "me"),
        ("sort", "due"),
        ("limit", PER_LIST),
    ];
    let jobs = ask(client, server, token, id, "jobs", format!("/api/service/{part}/jobs"), &jobs_query);
    let orders = async {
        // This list takes a person's id, not "me".
        let Some(me) = api::session_user_id(client, server, token).await else {
            return Ok(None);
        };
        let path = format!("/api/maintenance/workspace/{part}/orders");
        let query = [("status", "active"), ("assigneeId", me.as_str()), ("limit", PER_LIST)];
        ask(client, server, token, id, "orders", path, &query).await
    };
    let (floor, jobs, orders) =
        futures_util::future::join3(floor_mine(client, server, token, id), jobs, orders).await;
    // One module that fails doesn't hide the others.
    let keep = |result: AppResult<Option<Value>>| {
        result.unwrap_or_else(|error| {
            log::warn!("today: a module's work couldn't be read: {}", error.message);
            None
        })
    };
    Ok(Lists {
        floor: keep(floor),
        jobs: keep(jobs),
        orders: keep(orders),
    })
}

fn blank<T>(answer: &Answer<T>) -> WorkItem {
    WorkItem {
        server_id: answer.server.id.clone(),
        server_label: answer.server.label.clone(),
        workspace_id: answer.workspace_id.clone(),
        workspace_name: answer.workspace_name.clone(),
        id: String::new(),
        kind: WorkKind::Operation,
        task_id: None,
        number: String::new(),
        title: String::new(),
        detail: None,
        place: None,
        due_date: None,
        late: false,
        running_since: None,
        path: String::new(),
    }
}

/// The Today window's "Your work orders and jobs". Servers that can't be
/// reached are already named by `today_tasks`.
#[tauri::command]
pub async fn today_work(state: State<'_, AppState>) -> AppResult<WorkOutcome> {
    let (answers, _) =
        search_window::each_workspace(&state, today_window::MAX_WORKSPACES, workspace_lists).await;
    let today = Local::now().date_naive();
    let items = answers
        .iter()
        .flat_map(|answer| read_lists(&answer.value, today, &blank(answer)))
        .collect();
    Ok(WorkOutcome {
        items: sort_and_cap(items, MAX_ITEMS),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorKind;
    use serde_json::json;

    fn origin() -> WorkItem {
        WorkItem {
            server_id: "s1".into(),
            server_label: "Work".into(),
            workspace_id: "w1".into(),
            workspace_name: "Team".into(),
            id: String::new(),
            kind: WorkKind::Operation,
            task_id: None,
            number: String::new(),
            title: String::new(),
            detail: None,
            place: None,
            due_date: None,
            late: false,
            running_since: None,
            path: String::new(),
        }
    }

    fn card(id: &str, mine: bool) -> Value {
        json!({ "id": id, "name": "Final assembly", "workCenter": { "id": "c", "name": "Bench 1" },
            "workCenterText": null,
            "order": { "number": "WO-00002", "dueDate": "2026-12-28", "late": false },
            "item": { "number": "CP-200", "name": "Coolant pump" },
            "running": [
                { "id": "machine", "mine": false, "startedAt": "2026-12-24T08:00:00.000Z" },
                { "id": "e1", "mine": mine, "startedAt": "2026-12-24T09:00:00.000Z" }
            ] })
    }

    #[test]
    fn reads_the_work_of_every_module_once() {
        let lists = Lists {
            floor: Some(json!({ "running": [card("o1", true)], "assigned": [card("o1", true), card("o2", false)] })),
            jobs: Some(json!({ "jobs": [{ "id": "j1", "number": "SJ-1", "title": "Second pump hums",
                "customer": { "name": "Alder Valley Water" }, "dueDate": "2026-12-22", "overdue": true,
                "taskId": "t1" }] })),
            orders: Some(json!({ "items": [{ "id": "m1", "number": "MO-1", "workCenter": null,
                "asset": { "name": "Dryer" },
                "task": { "id": "t2", "title": "New valve", "dueDate": "2026-12-20T12:00:00.000Z" } }] })),
        };
        let today = NaiveDate::from_ymd_opt(2026, 12, 25).unwrap();
        let items = sort_and_cap(read_lists(&lists, today, &origin()), 10);
        let numbers: Vec<&str> = items.iter().map(|item| item.number.as_str()).collect();
        // The running one, then the late ones by day, then the rest.
        assert_eq!(numbers, ["WO-00002", "MO-1", "SJ-1", "WO-00002"]);
        assert_eq!(items[0].running_since.as_deref(), Some("2026-12-24T09:00:00.000Z"));
        assert_eq!(items[0].title, "CP-200 Coolant pump");
        assert_eq!(items[0].path, "/dashboard/workspace/w1/production/floor/operations/o1");
        assert!(items[1].late && items[2].late && !items[3].late);
        assert_eq!(items[1].place.as_deref(), Some("Dryer"));
        assert_eq!(items[2].task_id.as_deref(), Some("t1"));
        assert_eq!(items[3].running_since, None);
        assert_eq!(sort_and_cap(items, 2).len(), 2);
        assert!(read_lists(&Lists::default(), today, &origin()).is_empty());
    }

    #[test]
    fn a_module_that_is_off_is_no_error() {
        let answered = |status: &str| {
            AppError::new(ErrorKind::QuickAddFailed, format!("the server answered {status}"))
        };
        assert!(is_refusal(&answered("403 Forbidden")));
        assert!(is_refusal(&answered("404 Not Found")));
        assert!(!is_refusal(&answered("500 Internal Server Error")));
    }

    #[test]
    fn reads_days_and_times() {
        assert_eq!(day_of("2026-12-22"), NaiveDate::from_ymd_opt(2026, 12, 22));
        assert!(day_of("2026-12-22T12:00:00.000Z").is_some());
        assert_eq!(day_of("soon"), None);
    }
}
