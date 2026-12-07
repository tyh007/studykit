---
name: studykit-check
description: Verify a StudyKit change before reporting or committing — type check, tests, bundle budget, browser check, and the desktop (Rust/Tauri) build when it is affected. Use after any StudyKit code change, and when asked to test, check, or build the desktop app.
---

# Checking a StudyKit change

Run from `studykit/frontend` unless noted. Long steps go in the background
(`run_in_background`); wait for the notification, never poll or sleep.

## 1. Web (always)

| Step | Command | Pass |
|---|---|---|
| Types | `npx tsc --noEmit -p tsconfig.app.json` | no output |
| Tests | `npx vitest run 2>&1 \| grep -E "FAIL\|×\|Test Files\|Tests "` | 0 failed |
| Bundle | `npm run build:quality 2>&1 \| grep -iE "error\|entry "` | entry < 300 KiB gzip |
| Text | `npm run i18n:scan -- <changed .tsx>` | "Clean." |

Run a single area first (`npx vitest run src/features/study`) while iterating;
the full suite (~25 s) once at the end. Report the test count and entry size.

## 2. Browser (when the change is visible)

- `preview_start {name: "studykit-web"}` (localhost:5173). Read with
  `get_page_text` / `read_page`; screenshot only for layout.
- Backend for sync features: `docker compose -p studykit-w5 up -d --build backend`
  (port 3001). Test accounts are in `studykit/.env.w7-test` — never read
  passwords out of it; ask the user to sign in if needed.
- **Feature flags:** this browser has `studykit.v04.feature.*` overrides in
  localStorage from development, which can hide what a new visitor sees.
  To check as a new visitor:
  ```js
  // save + clear, then reload
  const k = Object.keys(localStorage).filter((x) => x.startsWith('studykit.v04.feature.'));
  sessionStorage.setItem('__flags', JSON.stringify(Object.fromEntries(k.map((x) => [x, localStorage.getItem(x)]))));
  k.forEach((x) => localStorage.removeItem(x)); location.reload();
  // after checking: restore
  Object.entries(JSON.parse(sessionStorage.getItem('__flags'))).forEach(([x, v]) => localStorage.setItem(x, v));
  ```
  Web and desktop both default to the new interface; collaboration flags
  stay off by default.
- `javascript_tool` stops after ~45 s: start long work as
  `window.__x = (async () => …)()` and read `await window.__x` later.
- Test data you create (courses, projects) stays in the local dev account;
  name it `W7 验证 …` so it is easy to recognise.

## 3. Desktop (when `src-tauri/` or storage namespaces change, and before a release)

Rust is installed via rustup; prefix commands with `. "$HOME/.cargo/env" &&`.

1. `cd src-tauri && cargo test --locked` (87+ tests).
2. `npm run desktop:bundle` (≈3 min, background) →
   `src-tauri/target/release/bundle/macos/StudyKit.app`.
3. `pkill -f studykit-desktop; open <app>`; look with computer-use
   (`request_access ["com.studykit.desktop"]`, then `app_screenshot`).
   The language dropdown can't be opened in the background; ask for
   full-screen control for that one step or ask the user to switch.
4. Watch the conversation panel and the board: storage errors show there
   (e.g. `unsupported domain namespace` meant the read allowlist in
   `src-tauri/src/ipc.rs` lacked a namespace the write list had —
   `DOMAIN_NAMESPACES` is now shared; add new namespaces there).

Signed release: `src-tauri/release-macos.sh` (needs the user's Developer ID
certificate and Apple ID env vars; see `RELEASE_SIGNING.md`). Never ask for
or type the Apple credentials yourself.

## Shell pitfalls (zsh)

- Quote globs: `grep --include='*.ts'`, not `--include=*.ts`.
- `$FILES` does not word-split in zsh; list files literally or use an array.
- `cd` in a backgrounded command does not carry over.
