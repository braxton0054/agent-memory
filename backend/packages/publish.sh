#!/usr/bin/env bash
# Publish both packages to npm. Run `npm login` first.
set -euo pipefail
cd "$(dirname "$0")"

if ! npm whoami >/dev/null 2>&1; then
  echo "Not logged in to npm. Run: npm login" >&2
  exit 1
fi

echo "Publishing memory-layer-mcp..."
(cd memory-layer-mcp && npm publish --access public)

echo "Publishing me-you-memory..."
(cd me-you-memory && npm publish --access public)

echo "Published:"
npm view memory-layer-mcp version
npm view me-you-memory version
