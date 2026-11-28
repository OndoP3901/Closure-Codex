# DSH 主题

在仓库根目录打开 PowerShell，运行下面的命令。主题和联动桥安装包会出现在本目录，版本号取自当前桌宠发行版。

```powershell
& '.\启动\Pack-DshPlugins.ps1'
```

在 DSH 自带的终端进入仓库根目录，运行以下命令安装本次生成的主题包。

```powershell
$version = (Get-Content -Raw -Encoding UTF8 '.\tauri\tauri.conf.json' | ConvertFrom-Json).version
dsh plugin --profile desktop add ".\启动\dsh-closure-codex-theme-$version.tgz"
```

安装或更新插件后，从系统托盘退出 DSH 一次，再从桌宠菜单启动。以后点击 DSH 旁的「启动」时，桌宠顶部的「启用主题」也会应用到已经打开的窗口。
