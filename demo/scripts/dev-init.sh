#!/usr/bin/env zsh
# Sets up a self-contained local test environment in demo/.dev:
#   library  = demo/temp
#   remote   = demo/.dev/remote (served by `npm run dev` at /__data)
#   secret   = demo/.dev/secret
set -euo pipefail

here=${0:A:h}
dev=${here:h}/.dev
mkdir -p "$dev"

if [[ ! -e "$dev/config.toml" ]]; then
  cat > "$dev/config.toml" <<'TOML'
library_root = "../temp"
cache_dir = "cache"
site_url = "http://localhost:5173"
remote = "dir:remote"
TOML
fi

DEMOS_HOME=$dev cargo run -q --manifest-path "${here:h}/publisher/Cargo.toml" -- init
