# 数据格式 · Data formats

## 本地问答交换 · Local answer exchange

`questions.json` 和 `remaining-questions.json` 使用 `schema: 2`。每份文件带有 `courseId`、`batchId`、`round` 和 `answerFormat`。新批次的文件关联标识由扩展生成。旧批次保留原有导出文件的兼容性。

Synthetic example for `questions.json`. The actual export includes full instructions and stable question IDs.

```json
{
  "schema": 2,
  "courseId": "example-export-scope",
  "batchId": "example-export-scope",
  "round": 1,
  "points": [{"id": "example-point", "name": "示例知识点", "questionIds": ["example-question"]}],
  "questions": [{"id": "example-question", "stem": "2 + 3 等于多少？", "type": "single", "options": ["4", "5", "6"]}],
  "answerFormat": {"instructions": ["将答案写成选项原文数组。"]}
}
```

`answers.json` 使用相同的课程、批次和轮次标识。使用原导出的 `pointId`、`questionId` 和选项原文，单选题或判断题只有一个答案。For multiple-choice questions, provide each selected option's full text.

```json
{
  "schema": 2,
  "courseId": "example-export-scope",
  "batchId": "example-export-scope",
  "round": 1,
  "points": [{"pointId": "example-point", "answers": [{"questionId": "example-question", "answers": ["5"]}]}]
}
```

勿修改导出标识。可省略不确定答案，由后续轮次补充。题干和选项可能是受保护的课程内容，分享前请取得许可。

## 社区库 · Community bank

社区库的 `main` 分支提供 `catalog.json` 与静态分片。目录采用 `schema: 1`，带有递增的 `version` 和 `shards` 对象。每个键是两位小写十六进制前缀，每个值是相应 `shards/<prefix>.json` 原始文件的 SHA-256。扩展按清单校验分片并复用摘要相同的缓存。

分片和普通贡献文件均为 `{"schema":1,"entries":[...]}`。每条记录包含题目指纹 `question`、按顺序排列且唯一的选中选项指纹 `options` 和答案集合指纹 `answer`。所有摘要使用 64 位小写十六进制。普通贡献文件只包含社区目录中尚未收录的题目，由用户自行提交，再由维护者审核收录。

自动纠错 PR 向 `corrections/` 写入单份候选，精确字段为 `schema`（1）、`question`、`previousAnswer`、`replacement`（标准分片条目）、`catalogVersion`、`verification`（`platform-incorrect-then-correct`）。候选必须与当前目录版本、题目及旧答案完全匹配。文件名取 `["msa-answer-v1", question, [previousAnswer, replacement.answer]]` 的 SHA-256 前 32 位加 `.json`。GitHub 分支以同一摘要和目录版本去重。候选不参与同步，维护者审核发布后客户端才会收到新分片。 [社区库数据格式](https://github.com/971872015/mastery-community-bank/blob/main/FORMAT.md)

Fingerprints hash UTF-8 JSON with SHA-256. Text is normalized using NFKC, with whitespace collapsed and the edges trimmed.

| Field | Canonical JSON value to hash |
| --- | --- |
| `question` | `[normalizedStem, questionType, sortedNormalizedOptionTexts]` |
| Each entry in `options` | `["msa-option-v1", questionFingerprint, normalizedOptionText]` |
| `answer` | `["msa-answer-v1", questionFingerprint, sortedSelectedOptionFingerprints]` |

Question types are `single`, `multi`, and `judge`. Sorting uses JavaScript's default string ordering. See the community repository's contributor guide for its additional checks, permissions and correction process.

Corrections apply only to an existing official-bank entry. Submissions with stale catalog versions, conflicting answers or duplicate pending corrections are rejected. Clients download replacements only after they have been reviewed and published in the catalog.
