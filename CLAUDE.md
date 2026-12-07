# StudyKit — notes for Claude

- Reply to the user in Chinese. UI copy is en-GB + zh-CN; the user reviews zh.
- Plan and progress: `studykit_v0.6_whiteboard_plan_cn.md` (append dated 进度 entries; don't re-read the whole file).
- Commit/push only when asked ("提交并推送"); branch `main`. Never commit `.env*`.
- Never read passwords from `.env.w7-test`, type API keys, or Apple credentials — ask the user.

Skills (`.claude/skills/`): `studykit-i18n` (UI text), `studykit-check` (verify / desktop build),
`studykit-ship` (plan entry, report, commit), `studykit-real-ai` (real-model tests).
Lessons and token-saving habits: `docs/WORKING_NOTES_cn.md`.

Quick commands (in `frontend/`): `npx tsc --noEmit -p tsconfig.app.json` ·
`npx vitest run` · `npm run build:quality` · `npm run i18n:scan [-- <file>]`.
