
"""Build the installable extension archive from an explicit file list."""
from argparse import ArgumentParser
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
import json

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = (
    "manifest.json", "worker.js", "popup.html", "popup.js", "ui.css",
    "core.js", "study.js", "native-course.js", "scheduler.js", "automation.js", "auto-worker.js",
    "auth-recovery.js", "auth-page.js",
    "auto-batch.js", "batch-download.html", "batch-download.js", "bank.js", "community.js", "community-corrections.js",
    "analysis-inference.js",
    *(f"icons/{size}.png" for size in (16, 32, 48, 128)),
)
TEXT = {"INSTALL.md": ROOT / "docs" / "INSTALL.md"}
TEXT.update({name: ROOT / name for name in ("LICENSE", "NOTICE.md", "DISCLAIMER.md", "PRIVACY.md", "CHANGELOG.md")})
TEXT["DATA-FORMAT.md"] = ROOT / "docs" / "DATA-FORMAT.md"


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    extension = ROOT / "extension"
    version = json.loads((extension / "manifest.json").read_text(encoding="utf-8"))["version"]
    output = args.output or ROOT / "dist" / f"mastery-study-assistant-v{version}.zip"
    output.parent.mkdir(parents=True, exist_ok=True)
    files = {name: extension / name for name in RUNTIME}
    with ZipFile(output, "x", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name, source in sorted((files | TEXT).items()):
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            contents = source.read_bytes()
            if source.suffix != ".png":
                contents = contents.replace(b"\r\n", b"\n")
            archive.writestr(entry, contents, compress_type=ZIP_DEFLATED, compresslevel=9)
    print(output)


if __name__ == "__main__":
    main()
