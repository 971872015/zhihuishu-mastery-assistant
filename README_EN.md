
# Mastery Study Assistant

[简体中文](README.md) · [Changelog](CHANGELOG.md) · [License](LICENSE)

An Edge extension for explicitly authorized, ungraded knowledge-point practice on Zhihuishu. Scan the mastery heatmap, collect questions across the course, use batch JSON or an AI API for answers, and continue after checking the platform's actual mastery percentage.

<p>
  <img src="docs/screenshots/ready.png" alt="Extension popup with the practice controls" width="328">
  <img src="docs/screenshots/batch.png" alt="Extension popup waiting for answers after scanning" width="328">
</p>

Screenshots show the installed extension running against a synthetic course.

## Install

1. Extract the release ZIP. In Edge, open `edge://extensions/`, turn on Developer mode, and choose **Load unpacked**.
2. Select the extracted folder containing `manifest.json`. If installing from source, select `extension/`.
3. Open the mastery heatmap for an authorized ungraded course, refresh it, and open the extension.

To keep existing browser data during an upgrade, update the files in the original extension folder and reload the existing extension entry. A different folder can produce a different extension ID and separate local storage.

## Use

- **Batch JSON**. Confirm authorization and choose **Scan all knowledge points**. The extension collects questions without submitting answers and downloads `questions.json`. Ask an AI service to follow the included `answerFormat`. Select `answers.json` or paste JSON, then import it to resume automatically.
- **Ollama**. Select API mode and Ollama. The default address is `http://127.0.0.1:11434` and the default model is `qwen3.5:4b`. Run the connection diagnostic, then start. The extension disables thinking mode for automatic practice.
- **OpenAI-compatible API**. Enter the Base URL, model, and optional API key under API settings. Grant access to the specific HTTPS host when prompted. The endpoint must support `chat/completions` and JSON object output.
- **Resume and review**. The extension uses the question content and exact option text to match answers after questions or options are reordered. It records completion after the platform heatmap reports 100%. Missing answers, changed questions, and confirmed low-score groups can be addressed using `remaining-questions.json`. Unconfirmed submissions stay flagged for review.

You can close the popup or switch tabs while the course tab and browser stay open. Browser and device sleep can suspend the task. Pause, stop, and continue keep the checkpoint. The local question bank and credentials are stored in the browser profile, and remote API mode sends questions and options to the provider you configure.

## JSON and troubleshooting

See the [JSON examples](README.md#json-示例) for both files. Copy the identifiers and round from the corresponding export. Use whole option text rather than its letter. If Ollama returns HTTP 403, add this extension's exact `chrome-extension://<extension-id>` origin to the Ollama server's `OLLAMA_ORIGINS`, keeping existing authorized origins, then restart the server. The ID is shown on `edge://extensions/`. If the task pauses, check the course page and the popup status before resuming.

Use synthetic data when reporting problems publicly. Check that you have permission to share course content before uploading exports to an AI service.

## Scope

This project is for software development research, technical exchange, and explicitly authorized ungraded practice. Follow applicable laws, platform terms, course rules, and academic integrity requirements. Do not use it for unauthorized exams, graded assessments, cheating, or other prohibited activity. AI answers and future platform compatibility are not guaranteed. The project has no official affiliation with Zhihuishu or related educational institutions. It is provided under the [MIT license](LICENSE). The [disclaimer](DISCLAIMER.md) does not replace authorization or exclude liability that cannot lawfully be excluded.

See [contributing](CONTRIBUTING.md), the [security policy](SECURITY.md), and [sources](NOTICE.md).
