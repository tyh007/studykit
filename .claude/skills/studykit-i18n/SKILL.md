---
name: studykit-i18n
description: Move StudyKit interface text into the en-GB / zh-CN string tables (translate a page, fix English left in the Chinese UI, add a file to the hard-coded-text check). Use whenever StudyKit UI text is added, changed or found untranslated.
---

# Translating StudyKit interface text

Tables: `frontend/src/shared/i18n/messages/en-GB.ts` and `zh-CN.ts`. Check list
(`MIGRATED`) and checker: `frontend/src/shared/i18n/tooling/hardcodedText.ts`.

## Steps (run in `frontend/`)

1. **Find the text** without reading whole files:
   - `npm run i18n:scan` — every unchecked UI file with a count.
   - `npm run i18n:scan -- <file>` — each flagged line (exit 1 while any remain).
   - The scanner misses text in plain strings: also
     `grep -n "set[A-Z][a-zA-Z]*('[A-Z]\|Error('\|title: \`" <file>`
     (errors, toasts, default titles saved as data).
2. **Edit in one batch** with `scripts/i18n_edit.py` (usage in its docstring):
   `use_t("export function Foo(")`, `jsx`, `attr`, `lit`, `rep`, then
   `K.add(after='<existing key>')` **then** `x.save()`. Every edit asserts its
   target first, and `K.add` checks keys before writing, so a mistake stops
   with nothing written. Existing keys with the same English are reused;
   different English under the same key stops — pick a new key name.
3. `npm run i18n:scan -- <file>` → "Clean.", then add the file to `MIGRATED`.
4. `npx tsc --noEmit -p tsconfig.app.json` and `npx vitest run <area> src/shared/i18n`.
5. Before finishing, run the full check (skill `studykit-check`).

## Rules that tests enforce

- zh must use **exactly the same `{placeholders}`** as en (i18n.test). If zh
  has no use for one (e.g. an internal id), drop it from **both**.
- Plurals: `K.plural(key, one, other, zh)`; call `t(key, { count })`.
- `const t = useT()` goes **before any early `return`** (hooks rule).
- The checker flags emoji **in comments too** (`↔`, `✅`) and entity text like
  `&nbsp;` (letters). Use `' '` in a constant; write "and" for `↔`.
- Text that is the same in every language but has letters (shortcut keys
  `⌘B / Ctrl+B`, LaTeX examples) goes in a module constant rendered as
  `{value}`; translate only the label.
- Some tests grep source for English (e.g. `IntentCapsule.audit.test.tsx`).
  If one fails after a translation, point it at the key, not back at English.
- Keep en values identical to the old English unless it is wrong, so existing
  UI tests keep passing.

## Text that comes from data or other layers

- **Stored English** (task source notes, kernel action names, permission
  reasons, draft statuses, `AI offline — …`): translate **at display** by
  code/pattern (`sourceNoteText`, `draftError` in IntentCapsule); do not
  change what is stored or the kernel.
- **Enums shown raw** (`status`, `kind`, `provider`): key per value,
  `` t(`area.status.${value}`) ``. Check the real value set in the type first
  (e.g. export jobs are `queued`, not `pending`).
- **Internal ids** (`proj_…`, `lec_…`) never belong in the UI: show the
  title or the kind instead.
- Default names saved as content (copies, "Blank notes · date") use the
  interface language at creation time.

## Chinese style (the user reviews zh copy)

Plain, short, spoken Chinese; no translationese. Use the project's terms:
课程 / 一节课 / 观点 / 摘录 / 证据 / 白板 / 讨论现状 / AI 助手 / 同步工作区.
Full-width punctuation, `“”` quotes, `…` not `...`. End the report with the
new zh strings grouped by screen so the user can review them.
