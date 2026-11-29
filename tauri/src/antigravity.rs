use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
};

use serde_json::{json, Value};
use url::Url;

use crate::{linked::Host, windows, workbuddy};

const QUOTA: &str = include_str!("../../shared/companion/antigravity-quota.js");
const TASKS: &str = include_str!("../../shared/companion/antigravity-tasks.js");
const LINKED_STATE: &str = include_str!("../../shared/companion/linked-state.cjs");
const ERROR_SUMMARY: &str = include_str!("../../shared/companion/error-summary.cjs");
const PRODUCT_PAGE: &str = "window === window.top && document.querySelector('.agy-shell, .agy-inset-shell') ? document.hasFocus() : null";

pub fn is_app(executable: &Path, local: &Path) -> bool {
    windows::same_path(executable, &self::executable(local))
}

pub fn executable(local: &Path) -> PathBuf {
    std::env::var_os("CLOSURE_ANTIGRAVITY_EXE")
        .map(PathBuf::from)
        .unwrap_or_else(|| local.join("Programs/Antigravity/Antigravity.exe"))
}

pub fn debug_port(roaming: &Path, executable: &Path) -> Option<u16> {
    let mut address = String::new();
    File::open(roaming.join("Antigravity/DevToolsActivePort"))
        .ok()?
        .take(4096)
        .read_to_string(&mut address)
        .ok()?;
    let port = address.lines().next()?.trim().parse::<u16>().ok()?;
    (port >= 1024 && windows::owns_listener(port, executable)).then_some(port)
}

pub fn account(local: &Path, roaming: &Path) -> Option<Value> {
    let executable = executable(local);
    let port = debug_port(roaming, &executable)?;
    let mut debugger = renderer(&executable, port)?;
    Some(
        debugger
            .evaluate(QUOTA)
            .filter(Value::is_object)
            .unwrap_or_else(|| json!({"quota":[],"accountStatus":"unavailable"})),
    )
}

fn renderer(executable: &Path, port: u16) -> Option<workbuddy::Debugger> {
    let server = executable
        .parent()?
        .join("resources/bin/language_server.exe");
    let pages = workbuddy::api(port, "list")?;
    let mut fallback = None;
    for target in pages
        .as_array()?
        .iter()
        .filter(|target| target["type"] == "page")
    {
        let Some(page) = target["url"]
            .as_str()
            .and_then(|value| Url::parse(value).ok())
        else {
            continue;
        };
        let Some(page_port) = page.port() else {
            continue;
        };
        if !matches!(page.scheme(), "https" | "http")
            || page.host_str() != Some("127.0.0.1")
            || !page.username().is_empty()
            || page.password().is_some()
            || !(windows::owns_listener(page_port, &server)
                || windows::owns_listener(page_port, executable))
        {
            continue;
        }
        let Some(socket) =
            workbuddy::socket_url(&target["webSocketDebuggerUrl"], port, "/devtools/page/")
        else {
            continue;
        };
        let Some(mut debugger) = workbuddy::Debugger::connect(port, &socket, executable) else {
            continue;
        };
        let active = debugger.evaluate(PRODUCT_PAGE);
        match active.as_ref().and_then(Value::as_bool) {
            Some(true) => {
                fallback = Some(debugger);
                break;
            }
            Some(false) if fallback.is_none() => fallback = Some(debugger),
            _ => {}
        }
    }
    fallback
}

#[derive(Default)]
pub struct Tasks {
    connection: Option<(u16, workbuddy::Debugger)>,
    instance: String,
}

impl Tasks {
    fn read(&mut self, local: &Path, roaming: &Path) -> Option<Value> {
        let executable = executable(local);
        let port = debug_port(roaming, &executable)?;
        if self.connection.as_ref().is_none_or(|(old, _)| *old != port) {
            let debugger = renderer(&executable, port)?;
            self.connection = Some((port, debugger));
        }
        let (_, debugger) = self.connection.as_mut()?;
        let current = debugger.evaluate("window.__closureAntigravityTasks?.snapshot() ?? false")?;
        if current != false {
            return Some(current);
        }
        debugger.evaluate(&format!(
            "(() => {{
                const errors = (() => {{const module = {{}}; {ERROR_SUMMARY}\nreturn module.exports}})();
                const linked = (() => {{const module = {{}}; const require = () => errors; {LINKED_STATE}\nreturn module.exports}})();
                {TASKS}\nreturn installAntigravityTasks(linked.createLinkedState) ?? false;
            }})()"
        ))
    }

    pub fn tick(&mut self, local: &Path, roaming: &Path, account: Value) -> Host {
        let snapshot = self.read(local, roaming);
        if snapshot.is_none() {
            self.connection = None;
        }
        let conversations = snapshot.as_ref().and_then(|value| {
            self.instance = value["instance"].as_str()?.to_owned();
            value["conversations"].as_array().cloned()
        });
        Host {
            instance: self.instance.clone(),
            connected: conversations.is_some() || account.is_object(),
            conversations: conversations.unwrap_or_default(),
            account: if account.is_object() {
                account
            } else {
                json!({"quota":[],"accountStatus":"disconnected"})
            },
        }
    }

    pub fn stop(&mut self) {
        if let Some((_, mut debugger)) = self.connection.take() {
            let _ = debugger.evaluate("window.__closureAntigravityTasks?.dispose()");
        }
        self.instance.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires the CDP-enabled Antigravity desktop app"]
    fn connects_live_antigravity_task_observer() {
        let local = std::env::var_os("LOCALAPPDATA").unwrap();
        let roaming = std::env::var_os("APPDATA").unwrap();
        let mut tasks = Tasks::default();
        let host = tasks.tick(Path::new(&local), Path::new(&roaming), Value::Null);
        assert!(host.connected);
        assert!(!host.instance.is_empty());
        tasks.stop();
    }

    #[test]
    #[ignore = "requires the running Antigravity desktop app with a selected model that exposes quota"]
    fn reads_live_antigravity_account() {
        let local = std::env::var_os("LOCALAPPDATA").unwrap();
        let roaming = std::env::var_os("APPDATA").unwrap();
        let account =
            account(Path::new(&local), Path::new(&roaming)).expect("Antigravity renderer");
        assert_eq!(account["accountStatus"], "ready");
        let quota = account["quota"].as_array().expect("quota array");
        assert!(!quota.is_empty());
        assert!(quota.iter().all(|window| {
            matches!(window["minutes"].as_u64(), Some(300 | 10080))
                && window["remaining"]
                    .as_f64()
                    .is_some_and(|value| (0.0..=100.0).contains(&value))
        }));
    }
}
