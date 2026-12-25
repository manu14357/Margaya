//! The Windows taskbar's right-click menu (jump list): Quick add, Search,
//! Files, Inbox and My tasks, and above them the items opened lately (the
//! tray's Recent). Each entry starts Margaya with a launch argument
//! (`launch.rs`); a running app gets it through single-instance.
//!
//! Linux .deb and .rpm installs get the same entries as `Actions=` in
//! `linux/margaya.desktop`. macOS has no dock-menu API in Tauri.

/// The jump list's tasks: (launch argument, copy key).
#[cfg_attr(not(windows), allow(dead_code))]
pub const TASKS: [(&str, &str); 5] = [
    ("--action=quick-add", "jumpList.quickAdd"),
    ("--action=search", "jumpList.search"),
    ("--action=files", "jumpList.files"),
    ("--open=inbox", "jumpList.inbox"),
    ("--open=my-tasks", "jumpList.myTasks"),
];

/// Names this process with the app's AppUserModelID (the identifier, which
/// the installers also put on the Start menu shortcut), so the taskbar button
/// gets the jump list however the app was started (Start menu, login item,
/// a link), then builds the list off the UI thread.
#[cfg(windows)]
pub fn init(app: &tauri::AppHandle) {
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    let identifier = app.config().identifier.clone();
    unsafe {
        if let Err(error) = SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(&identifier)) {
            log::warn!("could not set the app's taskbar identity: {error}");
        }
    }
    let tasks: Vec<(String, String)> = TASKS
        .iter()
        .map(|(argument, key)| (argument.to_string(), crate::i18n::t(key)))
        .collect();
    build_in_background(identifier, Vec::new(), tasks);
}

#[cfg(not(windows))]
pub fn init(_app: &tauri::AppHandle) {}

/// Recent items shown; Windows cuts a longer list itself.
#[cfg(windows)]
const MAX_RECENT: usize = 6;

/// Rebuilds the list with these recent items, as (launch argument, text).
/// An empty list takes them away, as after a sign-out.
#[cfg(windows)]
pub fn set_recent(app: &tauri::AppHandle, mut recent: Vec<(String, String)>) {
    recent.truncate(MAX_RECENT);
    let tasks = TASKS
        .iter()
        .map(|(argument, key)| (argument.to_string(), crate::i18n::t(key)))
        .collect();
    build_in_background(app.config().identifier.clone(), recent, tasks);
}

#[cfg(not(windows))]
pub fn set_recent(_app: &tauri::AppHandle, _recent: Vec<(String, String)>) {}

#[cfg(windows)]
fn build_in_background(
    identifier: String,
    recent: Vec<(String, String)>,
    tasks: Vec<(String, String)>,
) {
    // One at a time and in order, so an older list never replaces a newer one.
    static ORDER: std::sync::Mutex<u64> = std::sync::Mutex::new(0);
    static BUILDING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let turn = {
        let mut order = crate::state::lock(&ORDER);
        *order += 1;
        *order
    };
    std::thread::spawn(move || {
        let _building = crate::state::lock(&BUILDING);
        if *crate::state::lock(&ORDER) != turn {
            return;
        }
        if let Err(error) = build(&identifier, &recent, &tasks) {
            log::warn!("could not build the taskbar jump list: {error}");
        }
    });
}

#[cfg(windows)]
fn build(
    identifier: &str,
    recent: &[(String, String)],
    tasks: &[(String, String)],
) -> windows::core::Result<()> {
    use windows::core::{Interface, HSTRING};
    use windows::Win32::Storage::EnhancedStorage::PKEY_Title;
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PROPVARIANT};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
    use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
    use windows::Win32::UI::Shell::{
        DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW,
        SHStrDupW, ShellLink,
    };

    let exe = std::env::current_exe()
        .map_err(|_| windows::core::Error::from(windows::Win32::Foundation::E_FAIL))?;
    let exe = HSTRING::from(exe.as_os_str());
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
        let result = (|| {
            let list: ICustomDestinationList =
                CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
            list.SetAppID(&HSTRING::from(identifier))?;
            let mut slots = 0u32;
            let removed: IObjectArray = list.BeginList(&mut slots)?;
            // Windows refuses a category with an item the person removed.
            let removed = removed_arguments(&removed);
            let links = |entries: &[(String, String)]| -> windows::core::Result<IObjectArray> {
                let collection: IObjectCollection =
                    CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
                for (argument, title) in entries {
                    let link: IShellLinkW =
                        CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
                    link.SetPath(&exe)?;
                    link.SetArguments(&HSTRING::from(argument.as_str()))?;
                    link.SetIconLocation(&exe, 0)?;
                    link.SetDescription(&HSTRING::from(title.as_str()))?;
                    // An entry shows its System.Title.
                    let store: IPropertyStore = link.cast()?;
                    let mut value = PROPVARIANT::default();
                    let text = SHStrDupW(&HSTRING::from(title.as_str()))?;
                    (*value.Anonymous.Anonymous).vt = VT_LPWSTR;
                    (*value.Anonymous.Anonymous).Anonymous.pwszVal = text;
                    let set = store
                        .SetValue(&PKEY_Title, &value)
                        .and_then(|()| store.Commit());
                    let _ = PropVariantClear(&mut value);
                    set?;
                    collection.AddObject(&link)?;
                }
                collection.cast()
            };
            let recent: Vec<(String, String)> = recent
                .iter()
                .filter(|(argument, _)| !removed.contains(argument))
                .cloned()
                .collect();
            if !recent.is_empty() {
                let name = HSTRING::from(crate::i18n::t("tray.recent"));
                // Refused when the person turned recent items off in Windows:
                // the tasks below still show.
                if let Err(error) = list.AppendCategory(&name, &links(&recent)?) {
                    log::info!("no recent items in the jump list: {error}");
                }
            }
            list.AddUserTasks(&links(tasks)?)?;
            list.CommitList()
        })();
        CoUninitialize();
        result
    }
}

/// The launch arguments of the entries the person removed from the list.
#[cfg(windows)]
unsafe fn removed_arguments(removed: &windows::Win32::UI::Shell::Common::IObjectArray) -> Vec<String> {
    use windows::Win32::UI::Shell::IShellLinkW;
    let count = removed.GetCount().unwrap_or_default();
    (0..count)
        .filter_map(|index| {
            let link: IShellLinkW = removed.GetAt(index).ok()?;
            let mut buffer = [0u16; 2048];
            link.GetArguments(&mut buffer).ok()?;
            let end = buffer.iter().position(|c| *c == 0)?;
            Some(String::from_utf16_lossy(&buffer[..end]))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_task_is_a_launch_argument_with_copy() {
        for (argument, key) in TASKS {
            assert!(crate::launch::parse(&[argument]).is_some(), "{argument}");
            // English copy exists (t falls back to the key otherwise).
            assert_ne!(crate::i18n::t(key), key);
        }
    }
}
