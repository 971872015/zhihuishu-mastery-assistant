# 验收掌握度学习助手

## 可重复的回归

使用 Node.js 24 和 Python 3。在仓库根目录执行以下命令。每次使用一个新的临时目录，将候选包解压后交给浏览器测试。

```sh
node --test tests/*.test.js
work=$(mktemp -d)
python3 scripts/package.py --output "$work/candidate.zip"
python3 -m zipfile -e "$work/candidate.zip" "$work/candidate"
export MSA_BROWSER_EXE=/path/to/chrome-for-testing
for mode in install batch return recovery community controls login speed; do
  MSA_MASTERY_MODE="$mode" node tests/edge_extension.cjs "$work/candidate" "$work/$mode" || exit 1
done
```

升级用例在同一浏览器配置目录内将旧版扩展目录原地换成解压后的候选版本。将 `MSA_PREVIOUS_EXTENSION` 指向已解压的旧版发行包，再执行以下命令。应至少用 v1.4.0 执行一次。有 v1.3.0 时也执行一次，以覆盖旧设置的迁移。每次使用独立的浏览器配置目录。

```sh
MSA_MASTERY_MODE=upgrade MSA_PREVIOUS_EXTENSION=/path/to/extracted-previous \
  node tests/edge_extension.cjs "$work/candidate" "$work/upgrade"
```

Windows 也可以在 PowerShell 中设置 `$env:MSA_BROWSER_EXE`、`$env:MSA_MASTERY_MODE` 和 `$env:MSA_PREVIOUS_EXTENSION`，然后运行同一 Node 命令。默认浏览器为 Edge。

社区答案库的基线验收在答案库仓库中执行。 [mastery-community-bank v1.0.1](https://github.com/971872015/mastery-community-bank/tree/v1.0.1)

```sh
node --test
node scripts/check.mjs
```

| 测试范围 | 核验方式 |
| --- | --- |
| 安装、升级、扩展权限 | 从 ZIP 解压安装，检查弹窗和后台加载。对比原地更新前后的浏览器存储，检查权限和站点范围。 |
| 知识点识别和全课扫描 | 模拟热力图、真实样式的答题控件和复用的翻页组件。校验扫描、知识点和题目覆盖，以及免考标记的识别和冲突处理。 |
| JSON 与答案匹配 | 检查导出范围，导入有效、错配和重复数据，核验已知答案、补充轮次以及冲突处理。 |
| 自动作答、核验和返回 | 记录合成页面实际点击及提交，核对得分、热力图 100% 和连续处理。延后渲染结果和热力图，检查返回回退及断点。 |
| 后台、暂停、继续和停止 | 浏览器切换活动标签页，核对在途动作、已完成任务和未完成断点。 |
| 网络、延迟及异常状态 | 用受控响应和延迟加载观察重试、停顿和结果待核实处理。 |
| 社区同步、缓存、贡献和纠错 | 用合成社区清单和分片测试哈希、缓存、失败后的旧版本复用以及贡献资格。库仓库的校验命令覆盖合成贡献和纠错流程。 |
| 限速与登录失效 | 在合成课程测试运行中改速、设置持久化、结果和数据一致性。模拟登录和验证等待，检查原批次恢复。 |

自动化回归使用截获请求的合成课程和测试答案。它能测量浏览器内的状态和点击，真实课程、真实账号会话以及平台前端更新仍需本机验收。

## 在本机观察获准课程

需要支持命令行加载解压扩展的浏览器，例如 Chromium、Edge 或 Chrome for Testing。请使用仓库和候选扩展目录之外的专用浏览器配置目录。这个配置会按浏览器自身规则保存登录会话，后续可以继续使用。若专用配置已在另一个窗口打开，先关闭该窗口再运行。

```sh
node scripts/accept-local.cjs --browser /usr/bin/chromium \
  --extension /path/to/candidate \
  --profile /path/to/local-msa-profile
```

1. 在脚本打开的窗口先打开一次扩展弹窗以启动后台，再登录并打开一张获准自动化的非计分课程热力图。终端显示已接入后，从弹窗开始测试。脚本通过本机调试管道读取扩展的状态，课程标识、题目、答案和认证信息保留在浏览器内。
2. 扫描含未完成知识点的课程，检查从热力图进入、全课扫描和待答 JSON 下载。用该批次获准使用的答案完成一次导入，核对结果页全对、自动返回热力图、原知识点显示 100% 并继续下一项。终端新增满分计数需要同时有单次提交记录、结果页全对和热力图 100% 记录。
3. 用两个以上倍速运行，至少从较慢档调到较快档，再试一个自定义值。观察生效时机、预估时间和待确认页面。运行中切换标签页、暂停、恢复、停止。核对暂停和停止后页面动作停止，导入答案和已完成结果仍可复用。用同一专用配置重启浏览器，核对倍速保留。
4. 遇到自然失效的会话时，在原标签页完成平台登录及验证码，观察扩展返回原热力图并从原批次接续。脚本会比较登录等待前后的批次、已采集题目、已导入答案和完成记录。真实会话未在验收期间失效的，记录为本次未观察。
5. 核对结果后按需停止任务，在终端输入 `q` 结束观察。已观察到新满分题组和热力图核验时退出码为 0，本次未观察到时为 3。终端仅显示阶段、汇总计数和状态。验收记录只保留经确认的汇总结果，避免公开课程截图、URL、问题和答案。

脚本依赖同一仓库中的浏览器调试辅助模块。请在包含 `scripts/` 和 `tests/` 的候选分支检出目录运行。脚本接入扩展后台调试会话，验证浏览器休眠和后台服务工作线程被回收时的行为时，请关闭观察脚本，使用日常方式打开扩展并手动观察。
