# 隐私说明 · Privacy

## 数据在何处处理

课程标识、扫描题目、答案、掌握度和进度保存在当前浏览器配置文件的扩展本地存储。扩展使用这些数据在用户授权的课程标签页中执行练习。在同一路径重载旧扩展可保留这些数据。卸载扩展或清除扩展存储会清除本机副本，操作前请按需要保留已有导出。

登录恢复仅识别指向当前任务的智慧树官方登录和单点登录地址。账号、密码、Cookie 及验证码由浏览器和平台处理。扩展读取登录界面的状态，在用户确认协议并点击后操作该页的原生按钮。断点保存用于恢复的课程热力图地址及任务记录。

当选中的旧任务只记录了分数和提交时间，扩展可在你点「开始纠错」后请求临时浏览历史权限。查找限定在智慧树域名和每次提交前后各 12 秒，仅接纳与当前课程、知识点名称和知识点标识一致的记录。找回的地址保存在本机任务中，查找结束后释放该权限。

## 下载与分享

- 用户主动同步社区库时，扩展只从所填公共 GitHub 仓库下载目录与指纹分片。请求不携带课程题目、扩展答案缓存、GitHub 令牌或浏览器登录凭据。GitHub 可能按其服务政策处理访问日志。
- 待解答题目文件包含题干和选项，以及文件关联标识。旧版导出可能含真实课程标识。向外部服务分享前，使用者应确认课程内容和数据处理均有许可。
- 新增答案采用手动贡献。用户确认有权分享后，扩展下载只含题目、选项和答案指纹的文件，由用户决定是否通过公开 PR 提交。
- 自动纠错贡献默认关闭。按课程启用并配置 GitHub 提交权限后，扩展可向官方社区库发起公开 PR。曾在未注明 CC0 的候选版本启用功能的用户需要重新确认授权，已有候选仍保存在本机。纠错文件只包含指纹、目录版本和核验标记。课程标识、原题、原始解析和活动记录留在本机。GitHub 令牌仅保存在扩展会话存储，浏览器关闭或扩展重载后需重新提供。没有授权、API 权限或有效凭据时，候选保存在本机。
- 指纹可与已知题目关联。对两种贡献都需拥有公开分享及按 CC0 1.0 贡献的权利。GitHub 的公开 PR 通常会显示提交者账号。
- 公共问题单与安全反馈优先使用合成样本。需要纠错或删除已公开贡献时，联系社区库维护者。Git 历史、外部派生副本及旧缓存可能保留已传播的信息。

## English summary

Course data, progress and answers are stored in the current browser profile. A voluntary community sync downloads static fingerprint data from the selected public GitHub repository. Question exports include course material and may only be shared with permission. A voluntary contribution export writes fingerprint data to a local file and leaves submission to you. Fingerprints can be linked to known questions, so sharing still requires permission. Contact the community maintainers for correction or removal requests.

Legacy correction can request temporary browser history access. It looks for Zhihuishu result pages within 12 seconds of a saved submission and accepts only URLs matching the selected point and course. The extension saves accepted URLs locally and releases the permission after lookup.

Automatic correction contributions are off by default and enabled per course. With permission and GitHub credentials, the extension can open a public PR containing fingerprints, the catalog version and a verification flag. Question text, explanations and course identifiers stay on your device. GitHub credentials remain in extension session storage. Both contribution paths require redistribution rights under CC0 1.0.
