use std::{fs, io::Write, path::Path};

use serde::Deserialize;

use crate::{
    install::{Installs, Product},
    windows,
};

macro_rules! theme_files {
    ($($path:literal),+ $(,)?) => {
        &[$(($path, include_bytes!(concat!("../../themes/", $path)).as_slice())),+]
    };
}

const THEME_FILES: &[(&str, &[u8])] = theme_files![
    "windows-profile.cjs",
    "codex/attach.cjs",
    "codex/cdp.cjs",
    "codex/decoration.css",
    "codex/decoration.mjs",
    "codex/official-runtime.cjs",
    "codex/palette.cjs",
    "codex/palette/closure-dark.txt",
    "codex/palette/LICENSE",
    "codex/renderer-payload.cjs",
    "codex/theme-launcher.cjs",
    "dsh/desktop.cjs",
    "dsh/renderer.js",
    "dsh/src/theme.mjs",
    "dsh/src/palette.mjs",
    "dsh/src/theme.css",
    "workbuddy/lib/attach.cjs",
    "workbuddy/lib/cdp.cjs",
    "workbuddy/lib/launcher.cjs",
    "workbuddy/lib/renderer-payload.cjs",
    "workbuddy/lib/windows.cjs",
    "workbuddy/src/controller.mjs",
    "workbuddy/src/palette.mjs",
    "workbuddy/src/theme.css",
    "workbuddy/LICENSE",
    "antigravity/theme.cjs",
    "antigravity/theme.css",
];

const DSH_RUNTIME_FILES: &[(&str, &[u8])] = &[
    (
        "dsh/runtime/linked-state.cjs",
        include_bytes!("../../shared/companion/linked-state.cjs"),
    ),
    (
        "dsh/runtime/error-summary.cjs",
        include_bytes!("../../shared/companion/error-summary.cjs"),
    ),
];

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Codex,
    Dsh,
    WorkBuddy,
    Antigravity,
}

impl Agent {
    pub fn setting(self) -> &'static str {
        match self {
            Self::Codex => "codexLinked",
            Self::Dsh => "dshLinked",
            Self::WorkBuddy => "workbuddyLinked",
            Self::Antigravity => "antigravityLinked",
        }
    }

    pub fn open(
        self,
        installs: &Installs,
        theme_enabled: bool,
        owner: isize,
    ) -> Result<(), String> {
        self.theme(
            installs,
            if theme_enabled { "enable" } else { "link" },
            owner,
        )
    }

    fn theme(self, installs: &Installs, mode: &str, owner: isize) -> Result<(), String> {
        let (name, script) = match self {
            Self::Codex => ("Codex", "codex/theme-launcher.cjs"),
            Self::Dsh => ("DSH", "dsh/desktop.cjs"),
            Self::WorkBuddy => ("WorkBuddy", "workbuddy/lib/launcher.cjs"),
            Self::Antigravity => ("Antigravity", "antigravity/theme.cjs"),
        };
        let directory = installs.local.join("ClosureCompanionTauri/themes");
        install_theme_files(&directory)
            .map_err(|error| format!("桌宠内置主题写入失败（{error}）"))?;
        let mut command = windows::command(Path::new("node.exe"));
        command
            .env_remove("NODE_OPTIONS")
            .arg(directory.join(script));
        let mut codex_result = None;
        let mut dsh_executable = None;
        match self {
            Self::Codex => {
                let temp = tempfile::tempdir()
                    .map_err(|error| format!("无法创建主题结果目录（{error}）"))?;
                command
                    .args(["--mode", mode, "--from-menu", "--result"])
                    .arg(temp.path().join("result.json"));
                codex_result = Some(temp);
            }
            Self::WorkBuddy => {
                let launcher = installs.for_launch(Product::WorkBuddy, owner)?;
                command.env("CLOSURE_WORKBUDDY_EXE", launcher);
                command.args(["--mode", mode]);
            }
            Self::Dsh => {
                let executable = installs.for_launch(Product::Dsh, owner)?;
                command.env("CLOSURE_DSH_EXE", &executable).arg(mode);
                dsh_executable = Some(executable);
            }
            Self::Antigravity => {
                command.arg(mode);
            }
        }
        let output = command.output().map_err(|error| {
            if error.kind() == std::io::ErrorKind::NotFound {
                "请安装 Node.js 22 或更新版本，然后重启桌宠。".into()
            } else {
                format!("{name} 主题启动失败（{error}）")
            }
        })?;
        if output.status.success() {
            if let Some(executable) = dsh_executable {
                windows::show_application(&executable);
            }
            return Ok(());
        }
        if let Some(temp) = codex_result {
            if let Ok(result) = crate::settings::read_json::<serde_json::Value>(
                &temp.path().join("result.json"),
                64 * 1024,
            ) {
                if let Some(message) = result["message"].as_str() {
                    return Err(message.to_owned());
                }
            }
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        Err(stderr
            .lines()
            .find(|line| !line.trim().is_empty())
            .map(|line| {
                line.trim()
                    .strip_prefix("Error: ")
                    .unwrap_or(line.trim())
                    .to_owned()
            })
            .unwrap_or_else(|| format!("{name} 主题操作失败。")))
    }
}

fn install_theme_files(directory: &Path) -> std::io::Result<()> {
    for (relative, contents) in THEME_FILES.iter().chain(DSH_RUNTIME_FILES) {
        let file = directory.join(relative);
        if fs::read(&file).is_ok_and(|current| current == *contents) {
            continue;
        }
        let parent = file.parent().expect("theme file has a parent");
        fs::create_dir_all(parent)?;
        let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
        temporary.write_all(contents)?;
        temporary.persist(file)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "opens the locally installed Antigravity desktop app"]
    fn launches_antigravity_with_the_embedded_theme() {
        let local = std::path::PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap());
        Agent::Antigravity
            .open(&Installs::new(&local), true, 0)
            .unwrap();
        let directory = local.join("ClosureAntigravityTheme");
        let session: serde_json::Value =
            crate::settings::read_json(&directory.join("session.json"), 4096).unwrap();
        let id = session["id"].as_str().unwrap();
        assert!(directory.join(format!("{id}.ready")).is_file());
    }
}
