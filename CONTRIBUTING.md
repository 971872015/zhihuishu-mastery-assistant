# 贡献说明 · Contributing

## 扩展代码

- `extension/` 是可以直接加载的 Manifest V3 扩展。`native-course.js` 读取页面，`automation.js` 在课程标签页执行流程，`auto-worker.js` 保存断点。`auto-batch.js` 负责文件交换。
- `tests/` 使用合成课程与指纹样本。修改授权、提交、结果核验、社区同步、匹配或恢复流程时，覆盖相应的失败路径。请勿提交真实题目、账号标识、访问凭据、日志或课程截图。
- 经确认的安全问题请使用[私下反馈渠道](SECURITY.md)。其他问题可以使用公开议题，并附最小合成复现材料。

## 本机测试

需要 Node.js 24 与 Microsoft Edge。运行时无需安装 npm 依赖。使用尚不存在的独立浏览器配置目录。

```powershell
node --test tests/*.test.js
$env:MSA_MASTERY_MODE = 'return'
node tests/edge_extension.cjs extension (Join-Path $env:TEMP ('msa-return-' + [guid]::NewGuid()))
```

`MSA_MASTERY_MODE` 可选 `batch`、`return`、`recovery` 和 `community`。可用 `MSA_EDGE_EXE` 指定 Edge 可执行文件。`python scripts/package.py` 生成发行 ZIP。

## 社区答案

从扩展的「贡献答案」导出结果已核验的指纹文件。确认自己拥有分享及按 CC0 1.0 授权的权利，将文件放入独立社区库的 `contributions/` 目录，然后按其贡献指南创建 PR。维护者在纳入公开分片前核查格式、重复项、冲突和授权。纠错或删除时，请按社区库的流程报告指纹，避免公开课程原题、身份证明或登录信息。

Code contributions belong in the extension repository. Answer contributions use a user-initiated PR in the separate data repository. Use authorized fingerprint files and synthetic reproductions. Follow the community repository's license and reporting process. [社区贡献与纠错 / Community contribution and correction](https://github.com/971872015/mastery-community-bank/blob/main/CONTRIBUTING.md)
