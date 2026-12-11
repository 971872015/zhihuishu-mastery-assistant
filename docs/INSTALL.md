# 安装掌握度学习助手

1. 将所选版本的发行 ZIP 解压到固定目录。 [现有 v1.4.0 ZIP](https://github.com/971872015/zhihuishu-mastery-assistant/releases/download/v1.4.0/mastery-study-assistant-v1.4.0.zip) · [SHA-256](https://github.com/971872015/zhihuishu-mastery-assistant/releases/download/v1.4.0/mastery-study-assistant-v1.4.0.zip.sha256)
2. 在 Edge 打开 `edge://extensions/`，开启开发人员模式，点「加载解压缩的扩展」，选择含 `manifest.json` 的目录。
3. 打开已获准自动化的非计分课程掌握度热力图，刷新页面，勾选课程授权并开始扫描。
4. 在「同步社区答案库」确认来源后手动同步。浏览器会保留最近一次成功同步的快照。 [默认社区库](https://github.com/971872015/mastery-community-bank)
5. 尚未匹配的题目可用 `questions.json` 取得答案后导回。选用对话 AI 前，请确认有权分享导出内容。在「导入答案文件」中选取 `answers.json`，校验通过后会继续处理。
6. 运行期间可在弹窗调速。若会话失效，在原标签页完成登录和平台验证，扩展会接续保存的任务。 [候选版使用说明](https://github.com/971872015/zhihuishu-mastery-assistant/tree/codex/msa-cloud-001#readme) · [本机验收](https://github.com/971872015/zhihuishu-mastery-assistant/blob/codex/msa-cloud-001/docs/ACCEPTANCE.md)

从旧版升级时，在原扩展目录更新文件后重载原扩展条目，以复用本地缓存、批次和答题进度。旧版已经生成的待导入批次仍可使用对应答案文件。安装到新目录时，Edge 可能分配新的扩展 ID 和独立存储。

扩展详情会显示所安装的版本。登录恢复只使用支持的智慧树官方登录地址。「开始纠错」可能请求临时浏览历史权限，以找回旧版只保存分数的得分页。GitHub API 写权限仅用于主动启用的自动纠错贡献；下载答案库和手动贡献无需该权限。 [隐私说明](../PRIVACY.md)
