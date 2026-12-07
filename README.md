
# 掌握度学习助手

[English](README_EN.md) · [安装说明](docs/INSTALL.md) · [变更记录](CHANGELOG.md)

面向明确获准自动化的智慧树非计分知识点练习。扩展从掌握度热力图识别未完成知识点，可一次扫描全课程、交换题目和答案 JSON，或通过本机 Ollama、OpenAI 兼容 API 获取答案。它核对选项后提交，读取实际掌握度并继续下一项。

<p>
  <img src="docs/screenshots/ready.png" alt="扩展弹窗的课程入口和答题控制" width="328">
  <img src="docs/screenshots/batch.png" alt="扩展弹窗显示扫描完成并等待答案导入" width="328">
</p>

截图来自实际安装的扩展，课程和题目由隔离测试环境生成。

## 安装

1. 下载并解压发行 ZIP。在 Edge 打开 `edge://extensions/`，开启开发人员模式，再点「加载解压缩的扩展」。
2. 选择解压后包含 `manifest.json` 的目录。直接从源码安装时，选择仓库的 `extension/` 目录。
3. 登录智慧树，在已明确获准自动化的非计分课程打开掌握度热力图，刷新页面，再打开扩展。

从旧版升级时，使用原有扩展目录和扩展条目，以保留浏览器里的题库、答案和进度。加载到新目录可能产生新的扩展 ID 和独立的本地数据。

## 使用

| 答案方式 | 操作 |
| --- | --- |
| 对话 AI | 确认本课程允许非计分练习自动化，点「扫描全部知识点」。扩展完成扫描后自动下载 `questions.json`。按文件内的 `answerFormat` 请 AI 生成 `answers.json`，再选文件或粘贴 JSON，点「导入并继续」。 |
| 本机 Ollama | 选择「API」，在「API 配置」中选本机 Ollama，刷新模型并运行连接诊断，然后点「开始 / 继续」。默认地址是 `http://127.0.0.1:11434`，模型为 `qwen3.5:4b`，自动答题关闭思考模式。 |
| OpenAI 兼容 API | 在「API 配置」中选择此提供方，保存 Base URL、模型与可选 API Key。HTTPS 主机需要浏览器授权。接口需支持 `chat/completions` 和 JSON 对象输出。 |

- 扫描阶段只读取题组。导入答案后会重新读取题目，再按题干、题型和选项原文匹配。题目与选项顺序可以变化。
- 结果页先保存可核实的答题结果，再返回本课程热力图。实际读到 100% 后记为完成。缺答、新题或低分题组会进入补充流程。对话 AI 模式用自动下载的 `remaining-questions.json` 生成下一轮答案。提交结果仍不明确的项标记待核实。
- 可关闭弹窗或切换标签页。使用「暂停」「开始 / 继续」和「停止」控制原任务。浏览器退出后，在原课程重新确认授权即可续跑。
- 「本地题库」支持查询、删除及 JSON 导入导出。API 模式会优先尝试匹配已有本地答案。任务、题库和 API Key 保存在当前浏览器配置中。使用远程 API 时，题目和选项会发给所选服务。

## JSON 示例

`questions.json` 的最小结构示例。生产导出还带有完整的 `answerFormat`。

```json
{
  "schema": 2,
  "courseId": "demo-course",
  "batchId": "demo-batch",
  "round": 1,
  "points": [{"id": "native-1a2b", "name": "示例知识点", "questionIds": ["demo-question"]}],
  "questions": [{"id": "demo-question", "stem": "2 + 3 等于多少？", "type": "single", "options": ["4", "5", "6"]}],
  "answerFormat": {"instructions": ["使用导出文件中的标识，填写选项原文。"]}
}
```

`answers.json` 保留实际导出文件里的 `courseId`、`batchId`、`round` 和标识。答案值是选项原文数组。

```json
{
  "schema": 2,
  "courseId": "demo-course",
  "batchId": "demo-batch",
  "round": 1,
  "points": [{"pointId": "native-1a2b", "answers": [{"questionId": "demo-question", "answers": ["5"]}]}]
}
```

## 常见故障

| 现象 | 检查 |
| --- | --- |
| 等待打开获准课程 | 打开已登录的掌握度热力图，刷新后在该标签页打开扩展。只有确认课程许可后才能开始。 |
| Ollama 403 | 复制 `edge://extensions/` 显示的本扩展 ID。在 Ollama 服务环境的 `OLLAMA_ORIGINS` 中加入 `chrome-extension://<扩展ID>`，保留其他已授权来源，再重启 Ollama。 |
| Ollama 模型未找到 | 在 API 配置中刷新模型，选择已安装的精确标签，然后重试诊断。 |
| 导入提示批次或轮次不符 | 使用本次导出的原始标识，补充答案应对应最新的 `remaining-questions.json`。 |
| 结果待核实或页面无法识别 | 回到原课程热力图，核对实际百分比后接续。页面提示禁止自动化、计分或出现人机验证时，扩展会暂停。 |
| 页面切到后台后长时间停顿 | 确认 Edge 和课程标签页仍打开。标签页休眠和设备睡眠会中断计时，恢复后可接续。 |

导出的题目文件可能包含课程标识与非公开课程内容。只有在获准向所选服务提供这些数据时才上传。公共问题单请使用合成示例。

## 开发、来源与使用限制

[贡献说明](CONTRIBUTING.md)包含模块分工、测试及打包方式。[来源说明](NOTICE.md)列出参考项目和第三方代码情况。

本项目仅供软件开发研究、技术交流及明确获准自动化的非计分练习使用。使用者应遵守适用法律法规、平台服务协议、课程规则和学术诚信要求，不得用于未经授权的考试、计分考核、成绩作弊或其他违规用途。本项目不保证 AI 答案正确，也不保证与平台未来版本兼容，与智慧树及相关教育机构不存在官方关联。软件按 [MIT 许可证](LICENSE) 提供。[免责声明](DISCLAIMER.md)不替代实际授权，也不排除依法不得免除的责任。
