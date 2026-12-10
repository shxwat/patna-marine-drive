#!/bin/bash
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
project="$repo/unreal/PatnaSimulation"
engine="${UE_ROOT:-/Users/Shared/Epic Games/UE_5.8}"
editor="$engine/Engine/Binaries/Mac/UnrealEditor-Cmd"

if [[ ! -x "$editor" ]]; then
  printf 'Set UE_ROOT to the Unreal Engine install directory. Missing %s\n' "$editor" >&2
  exit 1
fi

if [[ "${1:-}" != "--import-only" ]]; then
  node "$repo/tools/unreal/export-junction.mjs" "$project/Import"
fi

mkdir -p "$project/Saved/Logs"
"$editor" "$project/PatnaSimulation.uproject" -run=pythonscript \
  "-script=$repo/tools/unreal/import-junction.py" -unattended -nop4 -nosplash -nullrhi \
  "-abslog=$project/Saved/Logs/ImportPatnaJunction.log"

test -s "$project/Content/PatnaJunction/PatnaJunction.umap"
