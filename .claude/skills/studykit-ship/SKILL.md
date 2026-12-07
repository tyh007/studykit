---
name: studykit-ship
description: Finish a piece of StudyKit work — record it in the v0.6 plan doc, report to the user in Chinese, and commit/push when asked ("提交并推送"). Use at the end of any StudyKit task and whenever the user says 提交, 推送, 下一步 or asks for progress.
---

# Finishing StudyKit work

## 1. Plan doc entry

File: `studykit/studykit_v0.6_whiteboard_plan_cn.md`. Add a dated entry after
the latest `**进度（YYYY-MM-DD，主题）**` block (find it with
`grep -n "^\*\*进度" … | tail -3`; insert with a Python anchor replace, do not
re-read the whole file). Shape:

```
**进度（2026-12-07，主题）**：一句话说做了什么。
- **改了什么**：…
- **顺带修的 / 发现的问题（没改）**：…
- **测试**：前端 A → B；首屏包 N KiB（gzip，预算 300）。
```

When an earlier "还没做 / 还缺" item is now done, strike it through in place
(`~~…~~（日期 已修，见下一条）`) rather than deleting it. Decisions go in
§11 (决定) as a dated 补充 under the related item.

## 2. Report to the user (Chinese)

- Lead with the outcome; then 改了什么 / 发现的问题 / 还没做 in short lists.
- Say plainly what was **not** verified (e.g. not seen in the browser).
- If zh copy changed, list the new strings by screen for review.
- Problems found but out of scope: describe and ask; do not fix silently.
- End with at most one question, the next decision (usually 要提交并推送吗？).

## 3. Commit and push — only when the user asks

```sh
cd studykit && git status --short           # check nothing unexpected
git add <paths>                             # never .env*, settings.local.json
git commit -q -m "<English summary line>

<why, in 2–5 wrapped lines>" && git push -q && git log --oneline -1
```

Branch is `main` (the user works on main). Report the short hash.

## 4. "下一步？" / progress questions

Read the latest 进度 entries and the §9 stage table, then give **one**
recommended next step with its size, plus a short list of what only the
user can do (two-person tests, interviews, Apple signing, decisions).
