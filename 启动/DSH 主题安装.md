# DSH 主题和桌宠联动桥的本地安装

## 使用发行 ZIP

解压完整 ZIP。在 `themes\dsh\` 中找到主题的 `.tgz` 文件，在 `plugins\dsh-companion\` 中找到联动桥的 `.tgz` 文件。

按住 Shift 右键点击一个文件，选择「复制为路径」。打开 DSH 的「插件 → 添加插件」，将完整路径粘贴到「包名或地址」。删掉复制时可能附带的首尾双引号，点击「安装」，成功后点击「立即启用」。第二个插件用相同方式安装。[发行包内的文件名](../README.md#dsh)

## 从源码打包

在仓库根目录打开 PowerShell，运行下面的命令。两个 `.tgz` 文件都会出现在「启动」目录，版本号取自当前桌宠发行版。

```powershell
& '.\启动\Pack-DshPlugins.ps1'
```

可以在「添加插件」中分别粘贴这两个文件的完整路径。若使用命令行，先从系统托盘退出 DSH，在能运行 `dsh` 的 PowerShell 中进入仓库根目录，按需执行对应命令。

```powershell
$version = (Get-Content -Raw -Encoding UTF8 '.\tauri\tauri.conf.json' | ConvertFrom-Json).version
dsh plugin --profile desktop add ".\启动\dsh-closure-codex-theme-$version.tgz"
dsh plugin --profile desktop add ".\启动\dsh-closure-companion-bridge-$version.tgz"
```

安装或更新插件后，从系统托盘退出 DSH 一次，再从桌宠菜单启动。以后点击 DSH 旁的「启动」时，桌宠顶部的「启用主题」也会应用到已经打开的窗口。
