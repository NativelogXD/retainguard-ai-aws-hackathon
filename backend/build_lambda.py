"""Build a clean Linux aarch64 (ARM64) deployment bundle for AWS Lambda Python 3.12.

Uses `uv pip install --python-platform aarch64-unknown-linux-gnu` so compiled
wheels (pydantic-core, cryptography, etc.) match AWS Lambda ARM64 directly from
Windows without requiring Docker. Excludes `boto3`/`botocore` dev-only `awscrt`
extras since Lambda uses its IAM Execution Role.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent
DIST_DIR = BACKEND_DIR / "dist_lambda"
SRC_DIR = BACKEND_DIR / "src"

LAMBDA_DEPS = [
    "strands-agents>=0.1.0",
    "pydantic>=2.9.0",
    "boto3>=1.35.0",
]


def main() -> None:
    if DIST_DIR.exists():
        shutil.rmtree(DIST_DIR)
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    cmd = [
        "uv",
        "pip",
        "install",
        "--python-platform",
        "aarch64-unknown-linux-gnu",
        "--python-version",
        "3.12",
        "--only-binary=:all:",
        "--target",
        str(DIST_DIR),
        *LAMBDA_DEPS,
    ]
    print("Installing ARM64 Linux wheels into dist_lambda/...")
    subprocess.run(cmd, check=True)

    # Copy application package `src/` alongside installed dependencies.
    shutil.copytree(
        SRC_DIR,
        DIST_DIR / "src",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "local_app.py"),
    )

    # Trim __pycache__ and dist-info bloat to keep Lambda zip lightweight and fast.
    for cache_dir in DIST_DIR.rglob("__pycache__"):
        shutil.rmtree(cache_dir, ignore_errors=True)

    total_bytes = sum(p.stat().st_size for p in DIST_DIR.rglob("*") if p.is_file())
    print(f"Lambda ARM64 bundle ready: {DIST_DIR} ({total_bytes / (1024 * 1024):.1f} MB unzipped)")


if __name__ == "__main__":
    main()
