#!/usr/bin/env bash
# Local desktop build. Signs with the "StudyKit Local Signing" certificate
# when it is in the keychain, so the key stored with "Always Allow" keeps
# working after each rebuild (an ad hoc signature changes every build).
# Without that certificate it builds ad hoc as before. Release builds use
# release-macos.sh (Developer ID) instead.
set -euo pipefail
cd "$(dirname "$0")"
if [ -z "${APPLE_SIGNING_IDENTITY:-}" ] && [ "$(uname)" = "Darwin" ]; then
  local_id=$(security find-identity -p codesigning 2>/dev/null | sed -n 's/^ *[0-9]*) \([0-9A-F]\{40\}\) "StudyKit Local Signing".*/\1/p' | head -n 1)
  if [ -n "$local_id" ]; then
    export APPLE_SIGNING_IDENTITY="$local_id"
    echo "Signing with StudyKit Local Signing ($local_id)"
  fi
fi
npx tauri build --bundles app
