# Mastery Study Assistant

[简体中文](README.md) · [v1.5.0 release ZIP](https://github.com/971872015/zhihuishu-mastery-assistant/releases/download/v1.5.0/mastery-study-assistant-v1.5.0.zip) · [Data formats](docs/DATA-FORMAT.md) · [Privacy](PRIVACY.md) · [Changelog](CHANGELOG.md) · [Acceptance tests](docs/ACCEPTANCE.md)

An Edge extension for explicitly authorized, ungraded knowledge-point practice on Zhihuishu. It scans the mastery heatmap, matches saved answers and optional community data on your device, then verifies actual mastery after submission. Use an answer file for unmatched questions. Running the extension requires no model installation or paid API.

<p>
  <img src="docs/screenshots/ready.png" alt="Extension popup with scan and community sync controls" width="328">
  <img src="docs/screenshots/batch.png" alt="Extension popup with scan progress and unmatched questions" width="328">
</p>

Screenshots show the installed extension on a synthetic course.

## Install and use

1. Extract the ZIP. In Edge, open `edge://extensions/`, enable Developer mode, and choose **Load unpacked**. Select the extracted folder with `manifest.json`, or `extension/` when using source code.
2. Choose **Sync community answer bank** to opt in. You can review the default source or enter another trusted public repository. The last successful sync remains available offline. [Community answer bank](https://github.com/971872015/mastery-community-bank)
3. Open and refresh the mastery heatmap of an authorized ungraded course. Confirm permission and choose **Scan all knowledge points**. Scanning reads the questions before any answers are submitted. Fully matched batches can proceed automatically. To check for new matches after updating the community bank while waiting for answers, choose **Start or continue**.
4. For unmatched questions, use the generated `questions.json` and its `answerFormat`. Share it with a service only if you have permission. Import the returned `answers.json` by selecting a file or pasting its JSON. You can import a partial set of follow-up answers, then import the rest in the same round.
5. The extension verifies the platform's actual mastery percentage, records 100% results, and returns to the heatmap. Address unmatched, new, conflicting or low-scoring groups with `remaining-questions.json`. Results that cannot be verified are flagged for review.

Isolated Edge tests verified answering, submission, and heatmap verification after closing the popup and switching tabs. Switching windows or apps, minimizing Edge, locking Windows, and recovery from natural sign-in expiry still lack real-environment verification. Pause, stop, and continue keep the checkpoint. When updating, reload the extension from its original folder to keep its local answer cache, imported answers, and progress. An unpacked extension loaded from another folder can receive a different ID and separate storage. [Acceptance scope](docs/ACCEPTANCE.md)

To review an existing course, open the mastery review section on the heatmap. Choose **Scan mastery**, then **Start corrections**. Eligible points below 100% are selected by default. The extension reuses existing questions and explanations, downloads unresolved questions together, and rescans mastery when the queue finishes. Edge may ask for temporary history access to recover an older result page. [Privacy](PRIVACY.md)

### Speed and sign-in recovery

The default speed is 1.0×. Choose a preset from 0.25× through 2.0× or enter a custom multiplier within that range. The setting takes effect during a run and persists across browser restarts. The popup shows the effective speed and an estimate for the current phase when enough course information is available. Slow responses can temporarily reduce the effective speed. The extension checks page readiness, answer selections, and results at every speed, and pauses on platform rate limits or verification challenges.

If the session expires, complete sign-in in the original tab. If the browser has filled the sign-in form and you have accepted the login agreements, you can also use the popup to continue on that page. Complete any verification challenge yourself. When the session is restored, practice returns to the original heatmap and continues from its checkpoint. If you paused or stopped while waiting, you can resume manually from the heatmap. [Privacy](PRIVACY.md)

## Contribute or correct answers

After a completed run, choose **Contribute answers**, confirm that you have the right to share the data, and save the fingerprint file. Review the data project's CC0 1.0 terms and open a GitHub PR yourself with the JSON file in `contributions/`. Its maintainers review authorization and conflicts before promoting entries into the public shards. Use the data project's reporting channels for corrections or removal requests. Keep course text and identifying information out of public reports. [Community contribution guide](https://github.com/971872015/mastery-community-bank/blob/main/CONTRIBUTING.md) · [Report a correction](https://github.com/971872015/mastery-community-bank/issues/new) · [Data formats](docs/DATA-FORMAT.md)

Automatic correction contributions are off by default. Enable them per course only if you can share the fingerprints under CC0 1.0. The extension can open a candidate PR when the platform rejects an official answer and verifies its replacement. You need a public fork, or maintainer access to the official repository, and a GitHub session token with the relevant write access. Maintainers review each correction before release. The next manual sync downloads the changed shard. [Privacy](PRIVACY.md)

## Troubleshooting

- For a sync failure, check that you entered a public GitHub repository with a valid `catalog.json` on `main`. The previous successful cache remains available.
- For an import batch or round error, use the current export and copy its identifiers exactly. Use full option text for each answer.
- For an unverified submission, check the actual percentage on the original heatmap before continuing. A platform restriction, graded exercise or CAPTCHA stops the task.
- If background processing stalls, check that Edge is running and the course tab is still open. Browser or device sleep may suspend the task.

This project is for software development research, technical exchange, and explicitly authorized ungraded practice. Follow applicable rules and academic integrity requirements. Use for unauthorized exams, graded assessments, or cheating is prohibited. The extension is independent of Zhihuishu and related educational institutions. It is provided under the [MIT license](LICENSE). [Disclaimer](DISCLAIMER.md) · [Source attribution](NOTICE.md)
