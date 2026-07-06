#!/usr/bin/env bash
set -euo pipefail

SPEC="${1:-openapi/ai-workspace.v1.yaml}"
OUT_DIR="${2:-sdk/generated}"

npx @openapitools/openapi-generator-cli generate -i "$SPEC" -g typescript-fetch -o "$OUT_DIR/typescript"
npx @openapitools/openapi-generator-cli generate -i "$SPEC" -g python -o "$OUT_DIR/python"
