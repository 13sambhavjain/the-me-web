# Source this before any node/npm/uv command:  source scripts/env.sh
# Keeps every tool and cache inside the project folder (user constraint).
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
export PATH="$ROOT/.tools/node/bin:$PATH"
export npm_config_cache="$ROOT/.cache/npm"
export UV_CACHE_DIR="$ROOT/.cache/uv"
export UV_PYTHON_INSTALL_DIR="$ROOT/.cache/uv-python"
export PLAYWRIGHT_BROWSERS_PATH="$ROOT/.cache/playwright"
