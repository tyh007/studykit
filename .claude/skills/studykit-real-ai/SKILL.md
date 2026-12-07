---
name: studykit-real-ai
description: Test StudyKit's AI features against a real model (DeepSeek etc.) in the local dev setup — set up the key, run each feature, judge the answers. Use when asked to test real AI, compare models, or debug an AI feature's output.
---

# Testing StudyKit with a real AI model

## Setup (the user does the key part)

1. Backend running: `docker compose -p studykit-w5 up -d --build backend`.
2. The user runs, in their own terminal (the key is typed hidden, never
   shown to you): `bash scripts/dev/set-test-ai-key.sh` from `studykit/`.
   It sets the same profile for both test accounts and ends with a one-word
   real chat. A wrong model name fails there (listing models does not catch it).
3. Or in the app: header **AI 设置** (`features/settings/AiSettingsPanel.tsx`).
   Never type an API key yourself.

Current choice: `deepseek-flash` (fast, good enough). `deepseek-v4-pro` was
3–6× slower and not better (2026-12-07).

## Running features

Use the browser preview signed in as a test account. Calls longer than
~45 s: `window.__x = (async () => …)()` then read `await window.__x`.

Features and where they live:
- Conversation `@AI`, `/tidy`, skills → `application/conversation/askAi.ts`
- Discussion status judgement → `application/conversation/judgeStatus.ts`
- Claim draft, output draft → `application/output/outputAiDraftUseCases.ts`
- Design tasks (JSON) → `features/ai/kernel/actions/safeActions.ts`
- Explain selection, study feedback → `safeActions.ts`, `application/study/studyUseCases.ts`

## What to check in each answer

- Language follows the conversation / interface; no label in front.
- **Plain text** — models return Markdown; `application/ai/plainText.ts`
  strips leftovers, prompts include `PLAIN_TEXT_RULE`.
- No internal markers left in saved text (`[CLAIM …]` is removed on accept
  by `withoutCitationMarkers`).
- JSON answers parse; ids map back; nothing outside the given context.
- Record time per call and a one-line quality verdict per feature in the
  plan doc entry.
