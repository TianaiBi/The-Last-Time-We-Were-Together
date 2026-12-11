#!/bin/zsh
cd -- "${0:A:h}" || exit 1
if ! command -v python3 >/dev/null 2>&1; then
  echo 'Python 3 is required. Install it, then run this launcher again.'
  read -r '?Press Return to close...'
  exit 1
fi
python3 serve.py
