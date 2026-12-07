
# 贡献说明

- `extension/` 是可直接加载的 Manifest V3 扩展。`native-course.js` 读取网页和定位控件，`automation.js` 在课程标签页执行流程，`auto-worker.js` 保存任务断点。题目交换格式、题库和模型调用分别在 `auto-batch.js`、`bank.js` 和 `ollama.js`。
- `tests/` 保存合成课程和回归测试。补充测试时使用合成题目与模拟标识，避免提交真实题目、答案、账号数据、日志或截屏。
- 更改授权、提交、结果或返回逻辑时，覆盖至少一种失败或恢复场景。按实际掌握度记录完成。在问题涉及安全风险时，使用 [安全反馈渠道](SECURITY.md)。

## 本机测试

需要 Node.js 24 与 Microsoft Edge。运行时无需安装 npm 依赖。使用不存在的独立浏览器配置目录。

```powershell
node --test tests/*.test.js
$env:MSA_MASTERY_MODE = 'return'
node tests/edge_ollama.cjs extension (Join-Path $env:TEMP ('msa-return-' + [guid]::NewGuid()))
```

`MSA_MASTERY_MODE` 可选 `batch`（176 个知识点）、`return`、`recovery`、`native`、`compatible` 和 `ollama`。兼容 API 测试通过本机替身请求验证，Ollama 测试需要已运行的本机服务、已授权的扩展来源和 `qwen3.5:4b`。可用 `MSA_EDGE_EXE` 指定 Edge 可执行文件，用 `MSA_OLLAMA_ORIGIN` 指定 Ollama 的本机端口。

`python scripts/package.py` 生成发行 ZIP。测试浏览器只使用合成页面，不连接实际课程。
