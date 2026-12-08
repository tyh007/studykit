# StudyKit memory + skill system: current code, product constraints, and local-first implementation options (as of 2026-12-08)

Code citations are `path:line` relative to `/Users/yht/Documents/personal projects/studykit/` (read-only inspection on 2026-12-08). Web citations are inline links.

## A1. Domain model and validation rules for memory and skills

### Takeaway
Memory and skills are already full v0.6 entities: memories need a source, go draft → active → retired, become active only when a person confirms them, and the personal/team split is tied to the container. Skills have versions, a scope, an origin and source links, and export as front-matter text. There is no relevance, tag, topic, expiry, use-count or embedding field anywhere in the model.

### Cited Findings
- `SourceLink { type: 'decision'|'message'|'excerpt'|'answer'|'card'; id; projectId? }`. `projectId` is set when a personal memory came from a project's conversation (W7). — `frontend/src/domain/conversation.ts:202-211`
- `MemoryItem extends EntityMeta { content: TextValue; layer: 'personal'|'team'; sources: SourceLink[]; status: 'draft'|'active'|'retired'; confirmedBy: Actor|null; confirmedAt: string|null }`. — `frontend/src/domain/conversation.ts:241-252`
- Memory validation (`CONVERSATION_VALIDATORS.memory`, `conversation.ts:450-463`):
  - content must not be empty;
  - layer ∈ {personal, team};
  - `sources.length === 0` → "a memory always links where it came from";
  - `confirmedBy` must be a user, never the AI;
  - `status === 'active'` needs both confirmedBy and confirmedAt ("a memory counts only once a person confirms it");
  - a personal layer goes in the personal container and only there (`isPersonalContainer(container) === (layer === 'personal')`).
- `Skill extends EntityMeta { name (≤80); summary (≤400); instructions: TextValue; params: SkillParam[] (≤20); origin: 'builtin'|'own'|'distilled'|'shared'; scope: 'personal'|'team'|'class'; version (int ≥1, +1 on every change); sharedFrom: {skillId, version}|null; sources: SourceLink[] }`. — `conversation.ts:213-239, 261-262`
- Skill validation (`conversation.ts:420-449`):
  - built-in skills cannot be stored, and the `builtin:` id prefix is reserved;
  - `origin==='shared'` requires `sharedFrom`;
  - `origin==='distilled'` requires at least one source;
  - personal container ⇔ `scope==='personal'`.
- `DraftCard` kinds include `'memory'` and `'skill'`, with `name?` used for a skill (`conversation.ts:60-89`). Only an AI answer may carry draft embeds (`conversation.ts:363-365`). `AiAnswer` records `skillId` and `memoryIds: string[]` ("Used memory: …", `conversation.ts:109-120`).
- The append-only types are message, mark, draft_outcome, verdict and snapshot. Memory and skill are mutable (LWW). — `conversation.ts:467`
- There are 5 built-in skills: skeptic, methods, outsider (`/reader`), examiner, screening (with a `criteria` param). Their English instructions are code, not records, with ids `builtin:<key>`. — `frontend/src/domain/skills.ts:16-71`
- `skillChoices(stored)`: the `/` list puts built-ins first, then stored skills sorted personal → team → class, then by name. Commands are derived from the name (lower-kebab, ≤40 chars). — `skills.ts:94-132`
- `skillAsText` exports front matter (`name`, `description`, `version`, `params`) followed by the instructions, "close to common agent-skill files". `skillFromText` parses it back. — `skills.ts:134-182`

### Inferences
- The schema already enforces the principles that matter (source required, only a person confirms, personal and team kept apart) at the trust boundary. A new design should extend this model, not replace it.
- Anything added for retrieval (embedding vectors, topics, last-used, use count, pinned or "always use") would be new fields or a separate derived index. A derived local index avoids touching the validators and the sync payloads.
- The skill export format is close to the Anthropic/agent "SKILL.md" front-matter style. That makes MCP exposure and import easy.

### Gaps
- `EntityMeta` (`domain/entityMeta.ts`) was not read in detail; the visibility and createdBy fields are assumed from usage.

## A2. Use cases and how memories and skills reach the prompt

### Takeaway
Every active memory the asker can see goes into the system prompt on every @AI call. There is no retrieval, ranking or size cap. Memories reach the model only as a plain bullet list, split into "this project" and "the person asking". Memory drafts appear only when the model chooses to emit a `kind:"memory"` card, and the base prompt gives the model no guidance on when to do that.

### Cited Findings
- `proposeMemory` creates a draft memory. Anyone may call it, including the AI on someone's behalf. — `frontend/src/application/conversation/conversationUseCases.ts:680-692` (helper `memoryIn` at 660-678 sets `status:'draft'`)
  - No UI caller exists. Grep finds no use outside the use-case file; drafts only come from `placeDraft`.
- `confirmMemory` sets status to active and sets confirmedBy/confirmedAt; it calls `requirePerson`. — `conversationUseCases.ts:694-704`
- `editMemory`, `retireMemory` (status → retired, reversible via "use again") and `forgetMemory` (hard remove) all require a person. — `conversationUseCases.ts:706-727`
- `placeDraft` is "the only way an AI suggestion reaches the board" (`conversationUseCases.ts:462-503`):
  - a memory draft becomes a draft `MemoryItem`, with `layer = personal if container.kind==='personal' else team` and `sources=[{type:'answer', id: message.id}]`;
  - the UI then immediately calls `confirmMemory`, so one click both places and confirms (`frontend/src/features/conversation/ConversationPanel.tsx:375-381`, comment: "'Remember' is the person confirming it").
- `rememberDraftForMe` (`conversationUseCases.ts:729-765`), in two transactions:
  1. The project records only a `draft_outcome` (placed, `result:null`), with nothing about the content.
  2. The personal container gets an active memory with `sources:[{type:'answer', id, projectId}]`.
- `saveDraftAsMySkill` (`conversationUseCases.ts:767-802`): same pattern. Creates a personal skill with origin `distilled`, summary taken from the first line (≤120 chars), and a source pointing back to the answer.
- `saveSkill` (`conversationUseCases.ts:815-845`): each save bumps `version`. Scope comes from the container: personal → personal, course → class, otherwise team.
- `shareSkill` (`conversationUseCases.ts:882-900`): copies the skill into the project or course with `origin:'shared'` and `sharedFrom:{skillId, version}`. Sharing again updates the same copy. Cannot share to personal.
- askAi prompt assembly (`frontend/src/application/conversation/askAi.ts`):
  - `BASE_SYSTEM` (61-74): "thinking partner, not a ghostwriter"; at most four short sentences, then a question back; draft cards in a ```cards JSON block; `kind` ∈ DRAFT_KINDS (memory included); a skill may be offered only for repeatable work, at most one per answer. Nothing explains when to propose a memory.
  - `remembered()` (106-119) writes two blocks: "Things this project asked you to remember:" (team) and "Things the person asking asked you to remember (in all their projects):" (personal). Each memory is one line `- content`.
  - `buildAskMessages` (121-148):
    - filters memories to `status==='active'` and puts all of them in the system prompt;
    - adds the skill instructions as "Skill to use:";
    - sends the last 30 messages as history (`HISTORY_LIMIT`);
    - clips each card to 2,000 chars.
  - `askAi` (196-233) records `memoryIds` = all active memories passed in, not the ones the model actually used, and `skillId`. A failure still writes a `failed` answer.
  - `parseAnswer` (150-189) has three rules:
    - a skill draft needs a non-empty `name` (clipped to 80);
    - only the first skill draft is kept;
    - total drafts are clipped to 8, while the prompt asks for at most 4.
- Which memories are given (`ConversationPanel.tsx:181-184`): `activeMemories = [...project memories, ...(personal.memoryOn ? personal.memories : [])].filter(active)`. Passed at `ConversationPanel.tsx:316`.

### Inferences
- "Used memory" currently means "everything that was in context". It is honest but coarse, and it grows linearly. With dozens of memories, each one costs tokens on every call, and attribution becomes meaningless. Selective retrieval (top-k plus pinned) would make `memoryIds` accurate and keep prompts small.
- The model has no instructions about what is worth remembering. A memory-proposal policy (what counts, how to phrase it, cite sources) is a missing piece. It must stay "only when asked / non-intrusive" (see A7).
- Sources for AI-proposed memories are always `{type:'answer'}`, i.e. the AI's answer, not the human message that motivated it. Finer provenance (the original message ids are available as `draft.sourceMessageIds`) is dropped for memory drafts.

### Gaps
- Not checked: the conversation use cases other than memory and skills (marks, tidy), and how the status judge (`useStatusJudgement.ts`) builds prompts. The plan says it does not read personal memory (whiteboard plan line 210).

## A3. UI surfaces

### Takeaway
There is a "What the AI remembers" page with two groups (mine / this project), a skills page, the `/` skill menu, and "Used memory" chips on each AI answer that link to the memory. Every memory row shows its source. The personal-memory switch is per device.

### Cited Findings
- `MemoryPage` (`frontend/src/features/memory/MemoryPage.tsx`):
  - header comment (1-9): "Two groups: mine (used in all my projects, never shared) and this project's… Every memory links back… can be edited, set aside or deleted. Personal memory can be switched off as a whole. Only confirmed memories reach the AI; drafts wait here for a person."
  - props (25-39): `personalOn`/`onPersonalOn`, `canEditProject`, and `focusId` (open at the memory clicked in an answer).
  - sort order (51-54): draft, then active, then retired, newest first within each.
  - source buttons (207-213) are labelled by type, with "elsewhere" added when the source is in another project.
  - actions: confirm or "use again" (235); retire / delete (249+).
- `SkillsPage` (`frontend/src/features/memory/SkillsPage.tsx:1-9, 55-199, 278-349`):
  - three groups: mine / this project / built-in (read-only);
  - an editor for name, summary and instructions, saved to personal or project;
  - share / update share, with the shared copy marked "current" or "older";
  - export to `.md` through a Blob download;
  - "Save as skill" opens the editor prefilled with a `SkillDraft {instructions, sources}`.
- `SkillMenu` (`frontend/src/features/conversation/SkillMenu.tsx:1-40`):
  - typing `/` lists skills grouped as built-in / mine / team / class; ↑↓ to move, Enter/Tab to pick, Esc to close; the box keeps focus;
  - `TIDY_CHOICE` (`command:tidy`) is a pseudo-skill.
- On each AI answer, `ConversationPanel.tsx:570-590` shows "used memory (N)" chips that open the memory page at that memory, or a "gone" chip if the memory was deleted.
- Memory and skill drafts get their own buttons (`ConversationPanel.tsx:620-690`):
  - memory: "Remember in this project" plus "Remember just for me";
  - skill: "Save as my skill";
  - "dismiss" for every draft; undo is available for your own outcome;
  - "Place all" skips memory and skill drafts (401, 518).

### Inferences
- The UI already does several transparency patterns that HCI research recommends (B4): it shows which memory was used, gives every memory a source, has a review/commit step, and offers a global off switch. What is missing:
  - per-conversation or "incognito" off;
  - topic grouping;
  - search across memories;
  - a contradiction or duplicate prompt when a new memory conflicts with an old one.

### Gaps
- The CSS and i18n copy for memory strings were not reviewed. The zh copy needs owner review per project convention.

## A4. Storage, sync, and permissions

### Takeaway
Memories and skills are ordinary board records in each container's store: IndexedDB (Dexie table `boardRecords`) on the web, and the SQLite `domain_records` JSON rows on desktop. Personal ones additionally sync to the account's private shelf (`/api/me/shelf`, per-record last-writer-wins on `updatedAt`). Team ones use the generic entity sync with role capabilities. Nothing is indexed for text or vector search.

### Cited Findings
- Web storage: `createDexieBoardRecordStore` reads every row of a container by `containerKey` and writes put/delete ops in one IndexedDB transaction. Rows look like `{key:'type:id', containerKey, type, id, value}`. — `frontend/src/platforms/web/dexieBoardRecordStore.ts:1-35`; schema in `frontend/src/lib/db.ts:69,177` (Dexie versions 3-7+).
- Desktop storage:
  - `createSqliteBoardRecordStore` reads the whole `board` namespace through the native API and then filters by container in JS ("The native API reads a namespace at once"). One native call is one SQLite transaction. — `frontend/src/platforms/desktop/sqliteBoardRecordStore.ts:1-35`
  - Table `domain_records(namespace, entity_type, id, payload TEXT JSON, updated_at, PK(namespace,entity_type,id))`. — `frontend/src-tauri/src/workspace/db.rs:290-305`
  - SQLite is accessed through `rusqlite = { version = "0.32", features = ["bundled","backup"] }`. — `frontend/src-tauri/Cargo.toml:46`
  - No FTS5 or vec tables exist; grep for fts/vec0/embedding in `src-tauri/src` found nothing.
- `repositories/boardRepository.ts:117` loads `memories: [...tables.memory.values()]` into the container state, so the whole container is in memory.
- Personal shelf (`frontend/src/app/v04/personalShelf.ts:1-12, 22-60`):
  - kept in the user's personal container;
  - shared-project sync has no rule for personal containers, so other members and the supervisor never see them;
  - the switch "Whether the AI may use personal memory" is per device, in localStorage `studykit.personalMemory.on.v1:<userId>`, and on by default.
- Shelf sync (`frontend/src/app/v04/personalShelfSync.ts:1-15, 95-191, 196, 238-252`):
  - per-record merge on `updatedAt`; a per-device `base` version tells "deleted here" apart from "new elsewhere";
  - syncs immediately, debounced after each change, and polls every minute;
  - `GET /me/shelf?since=`, `POST /me/shelf {items}`.
  - Mounted only for the `sync` flavour and only when signed in (`frontend/src/app/v04/accountShelfSync.ts:9-37`).
- Backend `/api/me/shelf` (`backend/routes/shelf.js:1-31`):
  - every query is scoped to `req.user.id`;
  - types are memory and skill; page size 500; at most 200 items per push; 64 KiB payload limit;
  - stale writes (older `updatedAt`) are rejected.
  - Table `personal_shelf(user_id, entity_type, entity_id, payload_json, updated_at, seq, deleted)` with index `(user_id, seq)`. — `backend/schema.sql:874-887`
- Sync permissions (`frontend/src/application/sync/registry.ts`):
  - capabilities include `memory.team.confirm` and `skill.share` (33-47);
  - owner and editor have both; commenter has only `board.contribute`/`conversation.post`; supervisor has `conversation.post`, `skill.share` and `contribution.read` (59-77).
  - `board/skill`: LWW, `write: own('skill.share')`, 128 KiB max (219-225).
  - `board/memory`: LWW; create needs `conversation.post` ("Anyone who posts may propose team memory"); updating or removing your own or others' needs `memory.team.confirm`; 64 KiB max (227-233).
- The project memory UI is editable only by owner and editor (whiteboard plan, `studykit_v0.6_whiteboard_plan_cn.md:479`).

### Inferences
- A vector or keyword index should be a local derived cache, rebuildable from the records, and never synced. That fits the existing pattern that only canonical JSON records sync. Embedding vectors (384 floats ≈ 1.5 KB as float32) would also bloat shelf payloads if stored in records.
- On desktop, the native bundled SQLite would accept FTS5 (bundled rusqlite builds include FTS5 by default; not verified in this repo) and could load sqlite-vec statically. On the web there is no SQLite, so the JS-side options are Orama or a brute-force cosine over a few hundred vectors.
- Because whole containers are already in memory, brute-force similarity over memories (which number in the tens to low hundreds) is trivially fast. A real ANN index is probably unnecessary for memories and matters only if conversations or excerpts are indexed.

### Gaps
- Did not verify whether rusqlite's `bundled` feature compiles FTS5 in this build. Check `libsqlite3-sys` features or run `PRAGMA compile_options`.

## A5. AI kernel, model providers, embeddings

### Takeaway
The v0.4 kernel provides an action registry, a permission gate, a context resolver, a draft layer, a provider router and a session store. Chat is text-only: no tool calling and no embeddings API anywhere. Providers are BYOK cloud (OpenAI-compatible, Anthropic and Gemini protocols, including Chinese providers such as DeepSeek, Kimi, GLM, Qwen/百炼, 豆包, 千帆, 混元 and SiliconFlow) or local Ollama on desktop.

### Cited Findings
- Kernel modules (header comments):
  - `actionRegistry.ts` (194 lines): typed product actions with `requiredScope`, `permission`, `preview`, `execute` and optional `undo`;
  - `permissionGate.ts` (257): enforces workspace flavour (local cannot use cloud), provider availability, visibility and cross-container scope;
  - `contextResolver.ts` (345): pure; "smallest viable scope wins", "never widen across containers automatically";
  - `draftLayer.ts` (411): suggested → generating → draft → accepted / rejected / failed / cancelled, append-only;
  - `sessionStore.ts` (311): Intent Capsule state.
  — all in `frontend/src/features/ai/kernel/`; actions in `kernel/actions/{safeActions,collabActions}.ts`.
- `ProviderChatRequest { messages: {role, content}[]; scopeSummary?; model? }`; response `{ content, provider: 'ollama'|'cloud', model?, sources? }`. `buildProviderRouter`: when local, uses `localAi` (Ollama) or throws `UnsupportedInLocalWorkspaceError`; when sync, uses cloud chat gated by the `ai.chat` capability. — `frontend/src/features/ai/kernel/providerRouter.ts:30-158`
- The AI agent plan confirms "工具调用：没有" (no tool calling): "`ProviderChatRequest` 只有文字消息，模型不能调用操作" (only text messages; the model cannot call actions). — `studykit_v0.6_ai_agent_plan_cn.md:18`
- Cloud provider presets are the same in two places (desktop `frontend/src-tauri/src/cloud_ai.rs:43-60`, server `backend/lib/ai-providers.js:5-20`):
  - openai, anthropic, gemini, openrouter, groq, deepseek, minimax, moonshot, zhipu, dashscope, volcengine, baidu, tencent, siliconflow, custom;
  - plus ollama on the server list;
  - the desktop key is stored in the OS keyring (`cloud_ai.rs:118-142`).
- Local AI is Ollama `discover()` (lists models) and `chat()`. — `frontend/src-tauri/src/local_ai.rs:79-173`
- Embeddings: grep for `embedding|vector|cosine` across `frontend/src` and `backend/lib`/`routes` finds only SVG `vectorEffect`. There is no embedding support.
- Real models used in testing: `deepseek-flash` and `deepseek-v4-pro`. v4-pro took about 18-34 s for concurrent requests. — `studykit_v0.6_whiteboard_plan_cn.md:595`
- A fixed bug: the backend used to replace the app's system prompt with a generic one. It is now preserved. — `studykit_v0.6_whiteboard_plan_cn.md:591`

### Inferences
- Because every provider is BYOK and many lack an embeddings endpoint (DeepSeek's chat API has none, to my knowledge; not verified), on-device embeddings (transformers.js on web; the same ONNX model or Ollama `nomic-embed`/`bge-m3` on desktop) avoid a per-provider embeddings dependency. They also keep memory text local.
- Memory consolidation, deduplication and proposal calls should go through the existing `ProviderRouter` on the user's own key, so the cost is the user's and should be visible ("费用可见", cost visible, `ai_agent_plan:70`).

### Gaps
- Whether the Ollama path supports embeddings was not checked. Ollama has an `/api/embed` endpoint, but StudyKit does not wire it.

## A6. Study mode review and scheduling

### Takeaway
There is no spaced-repetition algorithm (no SM-2 or FSRS) by deliberate decision. Review state is a label the user sets manually. The v0.6 plan keeps it that way: flip cards, a "要再看" (look again) label, and an optional "到某天考试" (exam on a date) that only affects ordering, with no reminders or stats.

### Cited Findings
- `ReviewState = 'unreviewed'|'understood'|'uncertain'|'review-later'`. The header says "Simple, no spaced repetition, no streak (per WP-04 scope: '不做完整 spaced repetition')" (no full spaced repetition). — `frontend/src/domain/study.ts:29-33, 347-370`
- `markReview`: "There is no automatic spaced-repetition; this is the simple, explicit state". — `frontend/src/application/study/studyUseCases.ts:625-633`
- The v0.6 study plan:
  - review is flipping cards, writing an answer is optional, "要再看" is optional (`studykit_v0.6_study_mode_plan_cn.md:77`);
  - "到某天考试" only puts look-again and long-unseen cards first: "不提醒、不推送、不统计" (no reminders, no push, no stats) (78);
  - decision 4: "做，只影响排序，不提醒" (do it; it only affects ordering, no reminders) (124).
- Memory in study (`study_mode_plan:93`):
  - "AI 不主动提议'你这个概念错了三次'" (the AI does not proactively propose "you got this concept wrong three times");
  - the memory page gains a "常翻回来看的问题" column (questions you keep coming back to), derived from review records, with sources; the user clicks "记住" (remember) only if they want to.
- Study skills: two built-ins are added, "出几道题考我" (quiz me) and "用更简单的话讲" (explain more simply), shown only when invoked (`study_mode_plan:92`).
- Memory and skills in study are stage S5, not yet built (`study_mode_plan:135`). Study is still on the v0.4 four-page structure (`whiteboard_plan:683`).

### Inferences
- Any "memory" design must not turn into a learner model that evaluates the student, such as mastery scores or "weak concepts" inferred automatically. A frequency signal from review records is allowed only as a descriptive suggestion that the user chooses to remember.

### Gaps
- None material.

## A7. Product principles that constrain a memory and skill design

### Takeaway
The constraints:
- the AI acts only when asked;
- two tiers: anything that enters the ledger (verification links, decisions, memory, deletion, speaking for someone) needs a human click;
- "白板现状" (board status) and "讨论现状" (discussion status) only describe, never advise;
- every memory has a source and a person confirms it;
- personal and project memory are strictly separate, and teachers and supervisors never see personal memory;
- StudyKit is "a free platform, not a tutor".

### Cited Findings
- Agent plan two tiers (`studykit_v0.6_ai_agent_plan_cn.md:23-32`):
  - Direct: viewing the board, reading sources, creating and editing own cards, moving and grouping, running skills, drafting.
  - Needs a nod: verification links, marking decisions, **"记入记忆"** (writing to memory), deleting any card, speaking in a group chat for someone. These are shown in a dashed-purple "suggestion" state until confirmed, and stay out of the gaps lens, contribution records and reports until then.
- "看得见全部，但不主动插手" (sees everything but does not step in) (`ai_agent_plan:34-42`):
  - the AI acts only when called (@AI, `/`, a request);
  - otherwise it writes what it sees in the "白板现状" area, "只描述，不建议" (describe only, do not advise): no popups, no push, no edits;
  - it updates after quiet periods or on refresh, uses the user's own AI account and can be switched off;
  - **user-set rules** ("每次我导入 PDF，就把要点放到这块区域", every time I import a PDF, put the key points in this area) are allowed; "规则只能由用户设，AI 不会自己加" (only the user sets rules; the AI never adds its own);
  - "不做：AI 自己判断什么时候该出手、主动提醒、催促" (not done: the AI deciding when to act, proactive reminders, nagging).
- Technical plan (`ai_agent_plan:61-71`):
  - one board action entry point for people, the AI and MCP;
  - tool calling with a step limit;
  - local small models fall back to draft cards;
  - MCP uses the same two tiers;
  - cost is visible per task.
- Group use (`ai_agent_plan:51-55`): anyone can undo AI actions; the AI may only move other people's cards; contributions are credited to the initiator "通过 AI" (via AI).
- "自由的平台，不是导师" (free platform, not a tutor) (`studykit_v0.6_study_mode_plan_cn.md:38-45`):
  1. no fixed step order;
  2. never evaluates the person (labels are the user's own);
  3. "AI 只答所问" (answers only what is asked): no proactive quizzing, lecturing or grading;
  4. copy describes, never commands;
  5. follows people's existing habits;
  6. constraints come only from teachers.
- Whiteboard plan:
  - principle 4: "AI 是群里的一员，不是作者" (the AI is a group member, not the author) (`studykit_v0.6_whiteboard_plan_cn.md:28-37`);
  - §5A.1 (243-252): memory proposals appear as an unobtrusive draft card in the conversation ("要记成团队的筛选标准吗？", save this as the team's screening criterion?) that takes effect only when someone clicks; answers show the memories and skills used, and you can click to view or turn one off; memories are grouped "我的 / 团队的" (mine / the team's), with sources, editable, deletable, and personal memory can be switched off; skills via `/`, can be saved, exported, and offered over MCP; **"个人记忆、私人卡片永远不可见"** to teachers and supervisors (personal memory and private cards are never visible);
  - risks table (270): "错误的记忆悄悄影响 AI → 记忆必须有出处、人确认才生效；每次回答显示用到的记忆；可删除、可整体关闭" (wrong memories quietly influence the AI → memories need a source and a person's confirmation; every answer shows the memories used; deletable; can be switched off entirely);
  - §7.7 (780-781): memory-item fields; "AI 只能创建草稿" (the AI can only create drafts); the personal layer lives only on the user's devices and account;
  - metric (826): "记忆被采纳率… 过半（太低说明 AI 乱提议）" (memory acceptance rate should be above half; lower means the AI proposes carelessly).
- W7 status (`whiteboard_plan:469-496, 524-530, 550-558`):
  - built: the two memory buttons, per-answer memory chips, the memory page, skills (write, distil, share, export), and account sync of the shelf;
  - **not built:** skills over MCP, teacher and class skill layers (W8), and real-model memory proposals (tested only with a fake model at the time);
  - built later: proactive "save as skill" offers (one per answer at most);
  - the personal memory switch is per device and does not sync.
- `docs/WORKING_NOTES_cn.md` has no memory- or skill-specific sections, only dev-process lessons such as the DOMAIN_NAMESPACES `board` read-allowlist bug (line 19) and the token-saving habits (35-43).

### Inferences
- Design implications:
  1. Memory writes are tier 2: a proposal, then a human click. They can never be silent auto-capture like ChatGPT's "reference chat history".
  2. Any background consolidation (deduplication, merging, finding stale memories) may only produce descriptive suggestions in a status-like area or on the memory page, never edits.
  3. Automatic extraction should be opt-in, a user-defined rule (for example "after each session, suggest memories"), because AI-initiated activity is otherwise forbidden.
  4. In study, no learner profiling.
  5. Personal memory never goes into a group or project prompt the asker didn't initiate, and never to the supervisor.
  6. Cost must be shown and must run on the user's key.

### Gaps
- §9 of the agent plan leaves pricing unresolved: whether the paid tier includes AI usage or BYOK only. That affects the budget for consolidation.

## B1. In-browser and desktop embedding models with Chinese support (late 2026)

### Takeaway
Small multilingual or Chinese embedding models already run in the browser through Transformers.js: ONNX Runtime Web with WebGPU, falling back to WASM. Typical downloads are about 45-130 MB at q8/fp16 with 384-512 dimensions. This is practical for a few hundred memories. The costs are a one-time download and slower in-browser speed.

### Cited Findings
- Transformers.js runs on ONNX Runtime with WebGPU or a WASM CPU fallback; the first load caches the model in browser storage. A Nov 2026 guide lists Xenova/multilingual-e5-small and Xenova/bge-small-zh-v1.5 at q8/fp16, about 45-130 MB, needing ≥4 GB RAM. — [aiposthub guide (2026-11-28)](https://www.aiposthub.com/transformers-js-browser-local-ai-webgpu-guide-20261128/)
- multilingual-e5-small: 384 dimensions, about 100 languages; an ONNX export is verified against the PyTorch weights (cosine 1.0); runs with `executionProviders: ["webgpu","wasm"]`. — [skillsafe-ai/multilingual-e5-small](https://huggingface.co/skillsafe-ai/multilingual-e5-small)
- bge-small-zh-v1.5 ONNX: fp32/fp16/q8, 512 dimensions, max 512 tokens; needs CLS pooling plus L2 normalisation. — [JasonYANG170/bge-small-zh-v1.5-ONNX](https://huggingface.co/JasonYANG170/bge-small-zh-v1.5-ONNX)
- A WebGPU-oriented quantised build runs on onnxruntime-web 1.31 / Transformers.js 4.3. fp16 needs the `shader-f16` GPU feature, otherwise it throws. — [JoramMillenaar/bge-small-zh-v1.5-vocab-quantized](https://huggingface.co/JoramMillenaar/bge-small-zh-v1.5-vocab-quantized)
- Alternatives:
  - Horizon-Labs/multilingual-embedding-small: 141M parameters, bge-m3-compatible, ONNX for transformers.js; its own benchmark average is 0.817 vs 0.804 for multilingual-e5-small (self-reported). — [HF model card](https://huggingface.co/Horizon-Labs/multilingual-embedding-small)
  - EmbeddingGemma (300M) also runs in Transformers.js. — [HF blog](https://huggingface.co/blog/embeddinggemma)
- Speed: browser WebGPU is about 1/3-1/4 of native MPS speed, and browser WASM about 1/6 of native OpenVINO CPU. — [Bekko Embedding paper, arXiv 2607.25180](https://arxiv.org/html/2607.25180)

### Inferences
- For a mixed Chinese/English academic user base, multilingual-e5-small (384-d; needs "query:"/"passage:" prefixes) or bge-small-zh-v1.5 (Chinese-centric) are the realistic defaults.
- The model should be downloaded lazily, only when the user turns on "smart memory recall". The rule in the user's memory file is to ask before downloads, which is also good UX.
- On desktop the same ONNX model can run in the WebView, or via Ollama embedding models if Ollama is present.
- With fewer than about 500 memories, embedding them all takes seconds even on WASM, and retrieval can be brute-force cosine in JS.

### Gaps
- No independent Chinese retrieval benchmarks (C-MTEB) were checked for these small models in this pass.
- The E5 prefix requirement comes from general knowledge, not a fetched source.

## B2. Local vector, keyword, and hybrid search options

### Takeaway
On desktop, SQLite FTS5 (keyword, with a trigram or jieba strategy for Chinese) plus sqlite-vec (`vec0`), fused with Reciprocal Rank Fusion (k=60), is the established local hybrid pattern. On the web, Orama offers BM25, vector and hybrid search in-process, but its Chinese tokenizer is labelled experimental. sqlite-vec in the browser needs a custom SQLite-WASM build.

### Cited Findings
- sqlite-vec upstream:
  - latest release v0.1.10-alpha.4; v0.1.10-alpha.1 added ANN indexes (rescore, DiskANN, ivf experimental); stable v0.1.9. — [asg017/sqlite-vec releases](https://github.com/asg017/sqlite-vec/releases)
  - SQLite WASM cannot load extensions dynamically, so sqlite-vec must be compiled into the WASM binary; the official browser build is published as `sqlite-vec-wasm-demo`. — [DeepWiki: sqlite-vec WASM](https://deepwiki.com/asg017/sqlite-vec/5.7-webassembly-(wasm)-integration)
  - Third-party browser bundles exist, e.g. `@dao-xyz/sqlite3-vec` (OPFS persistence). — [npm](https://www.npmjs.com/package/@dao-xyz/sqlite3-vec)
- Orama:
  - an in-process JS engine for full-text (BM25), vector and hybrid search; `mode:'hybrid'` with weights (example text 0.7 / vector 0.3). — [NearForm](https://nearform.com/digital-community/browser-based-vector-search-fast-private-and-no-backend-required/)
  - Chinese comes from `@orama/tokenizers` and is marked "experimental". — [npm @orama/tokenizers](https://www.npmjs.com/package/@orama/tokenizers)
- FTS5 and Chinese:
  - one approach keeps a parallel FTS5 table with the trigram tokenizer for CJK and routes queries by script. — [DEV: hybrid memory for agents](https://dev.to/programmingcentral/beyond-vector-search-how-to-build-a-production-grade-hybrid-memory-system-for-ai-agents-2o2f)
  - FTS5 by default treats an unspaced Chinese clause as one token, so a custom tokenizer is needed. One project fuses FTS5 BM25 with sqlite-vec via RRF and reranks with a cross-encoder. — [wchklaus97/hybrid-search-rag](https://github.com/wchklaus97/hybrid-search-rag)
  - pre-segmenting with jieba and then indexing with unicode61 is another option. — [SAG2, arXiv 2610.22588](https://arxiv.org/pdf/2610.22588)
- RRF: score = Σ 1/(k + rank), k=60. It is recommended over normalising BM25 and cosine scores directly. — [project-code-intelligence issue #5](https://github.com/cvandesande/project-code-intelligence/issues/5); Alex Garcia found RRF the most promising for sqlite-vec hybrid search. — [Simon Willison](https://simonwillison.net/tags/full-text-search/)

### Inferences
- For memories alone (tens to hundreds of short items), the simplest robust design is:
  - a keyword signal from a CJK-aware n-gram or bigram match done in JS;
  - an embedding cosine signal;
  - RRF fusion;
  - all of it in memory, on both platforms.
- FTS5 and sqlite-vec become worth it only if conversations, excerpts or notes are indexed too (thousands or more items) on desktop.
- The trigram tokenizer needs queries of 3+ characters, which is a problem for 2-character Chinese words. This claim is general knowledge, flagged as unverified by the search summary. Bigram tokenising or jieba is safer.

### Gaps
- Not checked: hnswlib-wasm and voy (Rust/WASM) for current maintenance status; with Orama and brute force available they are likely unnecessary at this scale.
- Not confirmed: the current version of `sqlite-vec-wasm-demo` on npm.

## B3. Cost of LLM-based memory extraction and consolidation

### Takeaway
In LLM memory systems most of the cost is at write time (extraction and consolidation calls); reading is cheap (one query embedding plus a few thousand tokens of context). With 2026 budget models (e.g. DeepSeek Flash: $0.15/M input on cache miss, $0.003/M on cache hit, $0.60/M output, off-peak) and prompt caching plus batching (Anthropic: 50% batch discount, cache reads at 0.1x), occasional user-triggered consolidation costs a fraction of a cent per run.

### Cited Findings
- Mem0's new algorithm (Apr 2026, vendor-reported):
  - LoCoMo 92.5, LongMemEval 94.4, under 7,000 tokens per retrieval; p50 0.88-1.09 s;
  - extraction collapsed into a single add-only LLM call, cutting extraction latency roughly in half;
  - full-context approaches use 25,000+ tokens. — [Mem0 blog](https://mem0.ai/blog/mem0-the-token-efficient-memory-algorithm)
  - Caveat: LoCoMo conversations average only about 9K tokens. — [Mem0 benchmarks guide](https://mem0.ai/library/agent-memory/ai-memory-benchmarks-in-2026)
- Independent work:
  - total cost on full LoCoMo was $6.75 for Mem0 (80.32%), $6.46 for LightMem and $35.19 for A-Mem, vs $229.73 for SOMEM (88.96%, of which $118.85 is construction). — [arXiv 2611.11929](https://arxiv.org/pdf/2611.11929)
  - write-time extraction dominates cost on LongMemEval. — [SAG-Mem, arXiv 2611.33124](https://arxiv.org/pdf/2611.33124)
  - extraction makes writes "thousands of times more expensive" than storing raw turns, while Mem0's read cost is just a query embedding. — [arXiv 2609.34227](https://arxiv.org/pdf/2609.34227)
- Results conflict: MemCoT reports Mem0 at 45.10 with GPT-4o-mini, using different scoring. — [arXiv 2604.08216](https://arxiv.org/pdf/2604.08216)
- DeepSeek pricing, late 2026, from third-party summaries of the official page; see the table below. — [morphllm (Dec 2026)](https://www.morphllm.com/deepseek-api); [paywithlocus](https://paywithlocus.com/guides/deepseek-api-pricing)
  - Off-peak rates are half of peak. Peak is 01-04 and 06-10 UTC on weekdays.
  - A cache hit means the start of the prompt repeats a recent request.

  | Per 1M tokens, off-peak | deepseek-flash | deepseek-v4-pro |
  |---|---|---|
  | Input, cache hit | $0.003 | $0.022 |
  | Input, cache miss | $0.15 | $0.66 |
  | Output | $0.60 | $1.98 |
- Anthropic: the Batch API charges 50% for all usage and stacks with caching; cache reads are 0.1x base input and cache writes 1.25x (5 min) or 2x (1 h); batches usually finish within 1 h (24 h maximum). Cache hits inside concurrent batches are best-effort (30-98%; one forum test saw 1/10). — [respan.ai](https://www.respan.ai/articles/anthropic-message-batches-api); [ACHIVX forum test](https://forum.achivx.com/threads/anthropic-batch-api-batching-does-not-make-a-shared-prompt-prefix-cheap)
  - One source (tygartmedia PDF) gives 0.025x for a cache read inside a batch, which conflicts with the others' 0.05x.

### Inferences
- Rough estimate (my arithmetic, assumptions stated): a consolidation pass over 100 memories (about 30 tokens each = 3K tokens) plus instructions (1K), with about 1K output, costs on deepseek-flash off-peak about 4K × $0.15/M + 1K × $0.60/M ≈ $0.0012 per run.
- Prompt caching helps most when the stable parts (system prompt, skills, pinned memories) are placed first and the variable parts (retrieved memories, the question) last. The current `buildAskMessages` puts memories and cards in the system prompt before the conversation, which is fine. But if retrieval changes the memory list per question, the cacheable prefix should stop before the memories.
- Retrieval (top-k) instead of injecting all memories lowers per-question cost more than any consolidation trick at large memory counts.

### Gaps
- Not fetched: official DeepSeek and Anthropic pricing pages; numbers are from secondary sources dated Oct-Dec 2026.
- No data on Chinese providers' (Qwen, GLM, Kimi) batch or cache discounts.

## B4. Privacy and consent UX patterns for AI memory, and HCI evidence

### Takeaway
Commercial products have converged on: view, edit and delete memories; a global off switch; temporary or incognito chats; project-scoped memory. HCI studies (2025-2026) find users' mental models of LLM memory are fragmented and often wrong. Users want lifecycle control: approve before saving, see which memory was used, and keep memory compartmentalised. StudyKit's current design already matches most of the recommendations.

### Cited Findings
- ChatGPT (OpenAI help page):
  - controls: "Reference saved memories" (an explicit, editable list) and "Reference chat history" (implicit, no list, launched 2025-04-10); turning off the first also turns off the second;
  - turning off chat-history reference schedules the remembered information for deletion within 30 days;
  - saved memories are separate from chats, so deleting a chat does not delete a memory;
  - Temporary Chat skips memory entirely;
  - some plans have search, sorting, auto-prioritisation and version history for memories. — [OpenAI Help: Memory in ChatGPT](https://help.openai.com/en/articles/8590148-memory-in-chatgpt)
- Claude (Anthropic):
  - project-scoped memory (each project separate), full control to view and edit, incognito chats that are not saved to memory, memory optional, and admins can disable it. — [Anthropic blog: Bringing memory to teams](https://claude.com/blog/memory)
  - Third-party guides say that since 2026 memory is organised as "Topics" you can edit or delete; you can pause (keeping memories) or reset (deleting all); turn memory off per chat before the first message; and deleting a chat does not remove what was learned from it. — [count.co](https://count.co/ai/claude-memory); [fast.io](https://fast.io/resources/claude-memory-guide/) (secondary, not verified against official docs)
- Zhang et al. (Tsinghua / Aalto / Melbourne), "Understanding Users' Privacy Perceptions Towards LLM's RAG-based Memory", 18 Chinese participants. — [arXiv 2508.07664](https://arxiv.org/html/2508.07664v1); [ACM DOI 10.1145/3733816.3760750](https://dl.acm.org/doi/10.1145/3733816.3760750)
  - Mental models: memory as a dialogue buffer, as training data, as active processing, or not understood at all.
  - Users wanted to "decide whether to add after generation" and to see "which memory was used".
  - Recommendations:
    - a "review and commit" pending state;
    - flagging contradictions with existing memories;
    - footnote or tooltip disclosure of the memory used;
    - context-specific "memory workspaces" toggled selectively;
    - timed deletion;
    - an incognito default;
    - confirming inferences;
    - a "book with a table of contents" organisation.
- "Relational Gains, Privacy Strains: … ChatGPT's Memory Feature" (ACM DOI 10.1145/3772318.3791635; venue likely CHI 2026, unverified; full text returned 403): most participants' mental models shifted once they saw what ChatGPT remembered; they suggested improvements in awareness, UX and privacy. — [ACM](https://dl.acm.org/doi/10.1145/3772318.3791635) (summary from search snippet only)
- "Towards Usable, Privacy Respecting Long-Term Memory…" (ACM DOI 10.1145/3772363.3799198): a survey of 211 UK users of ChatGPT, Copilot, Gemini and Claude. Users relied on non-technical mental models and wrongly believed deleting an account removes data from model weights; chat deletion was widely misunderstood. — [ACM PDF](https://dl.acm.org/doi/pdf/10.1145/3772363.3799198) (snippet only)
- Related: Rescriber (CHI 2025, user-led data minimisation, DOI 10.1145/3706598.3713701) and "It's a fair game" (CHI 2024, DOI 10.1145/3613904.3642385). — cited in search results above.

### Inferences
- StudyKit already has:
  - review-and-commit (draft → click);
  - "used memory" disclosure per answer;
  - a source on every item;
  - project vs personal workspaces;
  - a global personal off switch.
- Gaps against the HCI recommendations:
  1. Disclosure is "all memories in context", not "memories actually relevant or used". Retrieval would make the chips meaningful.
  2. No per-conversation or one-off "don't use memory" / incognito toggle.
  3. No contradiction or duplicate prompt when a new memory conflicts with an existing one.
  4. No topic or table-of-contents organisation or search on the memory page.
  5. The personal switch is per device, not per account, which can surprise users.
  6. Users need explanation of where personal memory lives (device plus a private account shelf; never visible to supervisors), because mental models are poor.
- Unlike ChatGPT's "reference chat history", StudyKit should never do implicit cross-chat recall. That would violate the source-required and human-confirm rules.

### Gaps
- Full texts of the two ACM papers were not accessible (403), so their findings above come from snippets.
- No study found specifically on memory UX in educational or study tools for students.
