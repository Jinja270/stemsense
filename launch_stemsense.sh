#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ -x ".venv/bin/python" ]]; then
  .venv/bin/python launch_stemsense.py
else
  python3 launch_stemsense.py
fi
