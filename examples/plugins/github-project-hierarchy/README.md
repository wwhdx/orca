# GitHub 项目任务树

在 Orca 右栏打开「GitHub 项目任务树」，连接 GitHub 用户或组织的 Project 链接。同一个 Project 可以包含多个仓库的任务。

- **新任务入项**。首次连接记录现有任务。之后 Orca 每分钟检查新入项，面板关闭时也会运行。待查看的建议显示在面板和状态栏中。
- **整理全部任务**。读取 Project 的所有可见、未归档 Issue 和草稿，生成完整的树形预览。也可在树中选中一张卡，再点「分析此任务」。
- **确认调整**。共用同一个 GitHub 父 Issue 的子任务会显示为同级。主题分组保存在 Orca。勾选并确认具体关系后，插件更新 GitHub 子议题。

草稿能参与主题分组。转换为仓库 Issue 后，可以参与 GitHub 父子关系。PR 和已归档的卡片不参与分析。手动添加到 Project 或命中 GitHub 自动添加规则的 Issue 都会进入分析范围。

## 本地加载

需要 Orca IDE 1.4.288 或更新版本、Linux 或 macOS，以及登录成功的 `gh` 和 `codex`。读取权限由 Project 权限决定，确认父子关系还需要对应仓库的子议题编辑权限。Codex 使用任务标题、描述、状态和当前归属生成建议。

```sh
orca-ide plugin system on
orca-ide plugin install ./examples/plugins/github-project-hierarchy
```

按 Orca 给出的指纹批准该插件后，打开侧栏面板。

```sh
orca-ide plugin open local.github-project-hierarchy --panel hierarchy
```

已连接的 Project、待处理建议和主题分组保存在 Orca 本机配置中。切回之前连接过的 Project 会恢复对应记录。

## 原生 Backlog

支持原生 Backlog 的 Orca 定制版可以从 Tasks 的 GitHub Project 表格视图绑定 Backlog。连接同一个本机 GitHub.com Project 后，可以在原生工具栏发起整理并确认建议。任务树和右栏共用整理状态。

Linux 定制包可以设置 `ORCA_BUNDLE_GITHUB_BACKLOG=1`，将插件放入安装目录的 `resources/optional-plugins/github-project-hierarchy`。用上面的安装命令传入该目录，再批准新版指纹。构建应用时可用 `VITE_ORCA_BACKLOG_PROJECT_ID` 和 `VITE_ORCA_BACKLOG_VIEW_ID` 指定初始绑定。
