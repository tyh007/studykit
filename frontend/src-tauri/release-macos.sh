#!/bin/sh
# Build a signed and notarised StudyKit for macOS (StudyKit.app + .dmg).
#
# Needs, from the release owner (never committed):
#   - a "Developer ID Application" certificate in the login keychain;
#   - APPLE_ID, APPLE_PASSWORD (an app-specific password from
#     appleid.apple.com) and APPLE_TEAM_ID in the environment.
# Tauri signs with the certificate, then sends the app to Apple for
# notarisation and staples the ticket. See RELEASE_SIGNING.md.
set -eu

cd "$(dirname "$0")"

identity=$(security find-identity -v -p codesigning | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -n 1)
if [ -z "$identity" ]; then
  echo "No 'Developer ID Application' certificate in the keychain." >&2
  echo "Create one at developer.apple.com > Certificates, then open it to add it to the keychain." >&2
  exit 1
fi

missing=""
for name in APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID; do
  eval "value=\${$name:-}"
  [ -n "$value" ] || missing="$missing $name"
done
if [ -n "$missing" ]; then
  echo "Set these first:$missing" >&2
  echo "APPLE_PASSWORD is an app-specific password, not your Apple ID password." >&2
  exit 1
fi

export APPLE_SIGNING_IDENTITY="$identity"
echo "Signing as: $identity"

[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
npx tauri build

app="target/release/bundle/macos/StudyKit.app"
codesign --verify --deep --strict "$app"
spctl --assess --type execute "$app"
echo "Signed and notarised: $app"
ls target/release/bundle/dmg/*.dmg
