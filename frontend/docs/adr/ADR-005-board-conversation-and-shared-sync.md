# ADR-005 — Board, conversation, and the shared-entity sync foundation

Date: 2026-12-02
Status: Proposed. Product decisions are confirmed in `studykit_v0.6_whiteboard_plan_cn.md` §11 (all eight, 2026-12-02); this ADR is the technical design for the build-once foundations in §7.0 of that plan. Open questions resolved 2026-12-02 (see the end); it becomes Accepted when W0 review closes.
Supersedes: the workbench shell parts of ADR-003 (§1–§3, the panel layout in §6). ADR-003 §4 (AI thread model) and §5 (sharing) remain and are extended here.
Related: ADR-001 (no router), ADR-002 (native source assets), ADR-004 (legacy literature mapping). Strategy: `studykit_v0.5_product_strategy_cn.md` §3A.

## Context

v0.6 replaces the VS Code-style workbench with **a board on the left and a conversation on the right**. Members and the AI talk in the conversation; decisions, questions and tasks from it become cards on the board; cards are dragged into the conversation. Groups write one document with paragraph-level turn-taking (plan §7.6). Memory and skills accumulate per person and per team. Later (W8), supervisors and teachers read contribution records that must be tamper-evident.

The confirmed principle is **build the foundations once** (plan §7.0): every later stage should add UI and rules, not change storage, sync or the channel.

What exists today, and what does not hold up:

| Area | Today | Problem for v0.6 |
|---|---|---|
| Op log cursor | `collab_op_log.created_at` is `COALESCE(client createdAt, NOW())`; `GET /pull` filters `created_at > cursor` (`backend/routes/collab.js`) | **Latent bug.** A device that was offline pushes ops with older client timestamps; members whose cursor already passed that time never receive them. Client clocks also skew ordering. |
| Author of an op | `collab_op_log` has `client_id` but no authenticated user column; author checks read `authorId` / `createdBy` from the payload | No server-recorded actor per op. Contribution records cannot rest on payload claims. |
| Server checks | `checkThinkingOp` / `checkAiThreadOp` call `findLatestPayload`, which scans every op of a kind in the project for each check | O(n) per op, and one hand-written function per entity family. |
| Server state | Op log only; no current-state table | New members replay the full log; checks replay history. |
| What syncs | Collaboration ops, AI threads, brainstorms and disagreements. **Points (`claim`), excerpts (`evidence`) and links do not sync** (P5b copies quotes into disagreement views instead) | The shared board needs the same points and excerpts on every member's device. |
| Client send path | Per-family code: `enqueue*` helpers in `syncService.ts`; `thinkingSync.ts` diffs rows against hashes kept in `localStorage` | Each new entity type needs its own send path. |
| Transport | HTTP push / pull with polling (`tick`) | No push, no presence, no locks, no typing indicator. |
| Integrity | Rows can be changed by anyone with database access; nothing detects it | Contribution records would be unverifiable, and integrity cannot be added retroactively to rows already written. |
| Roles | `owner`, `editor`, `commenter`, `viewer` (`collab_memberships.role` CHECK) | No read-only supervisor / teacher role that sees contributions but not private material. |
| Containers | `ContainerRef` is `project` (research) or `course` (study) (`domain/workspace.ts`) | Board, conversation, memory and skills must hang off the container, not Research-only ids. Private data that should follow a user across their own devices has no container. |
| Native storage | One `domain_records(namespace, entity_type, id, payload, updated_at)` table; pairs allow-listed in `src-tauri/src/ipc.rs` `validate_domain_pair`; 2 MiB per record | New entity types need allow-list entries; one record per card keeps payloads small. |

## Decision

### 1. Scope

This ADR fixes: the container model, the common entity envelope, board and conversation entities, the memory and skill schema, the sync registry, server storage (sequence, actor, hash chain, current state), the real-time channel (all message types), roles, visibility, the text-field seam and export. It does **not** fix board interaction details (plan §3–§4 are the spec), the teacher UI or assignment flow (ADR-006, W8), or a CRDT text model (only the seam for it).

### 2. Containers

- `ContainerKind` gains `personal`: one per user, with no mode. It holds that user's private entities (personal memory, private cards' backing records when the user wants them on their other devices, personal skills).
- Board, conversation, memory and skill entities carry a `container: ContainerRef`, never a bare `projectId`. Research uses `project`; Study adopts the same entities with `course` later without schema changes.
- On the server, `collab_projects` is the container row. It gains `container_kind TEXT NOT NULL DEFAULT 'project' CHECK (container_kind IN ('project','course','personal'))`; the existing `kind` column is the research project type (`empirical`, …) and keeps that meaning. A `personal` container is a row with exactly one member (owner) and `container_kind = 'personal'`, created on first sign-in. Syncing a personal container is therefore syncing one's own devices, over the same protocol.

### 3. Common entity envelope

Every entity that may sync carries, in addition to its own fields:

```ts
interface EntityMeta {
  readonly id: string;                 // client-generated ULID
  readonly container: ContainerRef;
  readonly createdBy: Actor;
  readonly updatedBy: Actor;
  readonly createdAt: string;          // client clock, informational only
  readonly updatedAt: string;          // client clock, informational only
  readonly visibility: 'shared' | 'private';
  readonly rev?: number;               // server seq of the last accepted write (set on pull)
}

type Actor =
  | { kind: 'user'; userId: string }
  | { kind: 'ai'; userId: string; provider: string; model: string }   // userId = who asked
  | { kind: 'agent'; userId: string; agentName: string }               // MCP, P6b
  | { kind: 'import'; userId: string; source: string };
```

- New entities have the envelope from W1. Existing research entities (`claim`, `evidence`, `link`, `idea`, `disagreement`, `task`, `output_*`, `ai_*`) get it in W2 through a read-time upgrader: missing fields are filled as `createdBy = updatedBy = { kind: 'user', userId: <local owner> }`, `visibility = 'shared'` for entities that already sync and `'private'` otherwise, and flagged `metaInferred: true` so reports never present inferred authorship as recorded fact (same honesty rule as P6a's "written before sources were recorded"). Entities that already have overlapping fields are mapped, not duplicated: `AiThread.createdBy: string` becomes `Actor` (`'local'` → the local owner); `AiThread.visibility` maps to `shared` / `private`; `publishedAt` (P4b's "waits for an explicit decision before first leaving this device") is kept and still gates the first push.
- P6a `origin` on output paragraphs stays; `Actor` does not replace it. `origin` describes the text's provenance; `Actor` describes who performed the write.
- **The server never trusts `createdBy` / `updatedBy` for authority.** It records the authenticated user per op (§7) and rejects an op whose `updatedBy.userId` differs from the caller.

### 4. Board and conversation entities

New native namespace `board` and new `research` pairs; added to `validate_domain_pair` and to the Dexie schema (one version bump).

| Namespace / type | Fields (besides envelope) | Notes |
|---|---|---|
| `board/board` | `viewport`, `lens: 'board' \| 'outline' \| 'gaps'`, `regions: {id,name,bounds}[]` | One per container. Replaces `WorkbenchState`. |
| `board/item` | `ref: CanvasObjectRef`, `x, y, w, h, z`, `collapsed`, `excerptsDocked: boolean` | One record per card. `ref` reuses `CanvasObjectRef` (`free` / `knowledge`). Position is never interpreted as meaning. |
| `board/free_card` | `text: TextValue`, `hintRole: CognitiveRole` | Ideas typed on the board that are not yet another entity. Migrated from `canvas/free_node` and `research/idea`. |
| `board/group` | `name`, `bounds` | Visual only; owns nothing. |
| `board/link` | `from, to: CanvasObjectRef`, `style`, `semanticRef?: { type: 'link' \| 'disagreement', id }` | Purely visual unless `semanticRef` is set; **semantic links are the existing `research/link` (ClaimEvidenceLink: supports / contradicts / qualifies) or `research/disagreement`**, never a second relation store. |
| `board/snapshot` | `takenAt`, `label`, `items` (positions), `decisionIds`, `headSeq` | Meeting snapshots for "what changed since last meeting". Positions only; entity content is read at `headSeq` from the op log. |
| `research/conversation` | `kind: 'main' \| 'legacy-thread'`, `title` | One `main` per container. Existing `ai_thread`s become `legacy-thread` (read-only history, ⌘K). Stored as the existing `ai_thread` type with a `kind` field to avoid a data move. |
| `research/message` | `conversationId`, `body: TextValue`, `replyTo?`, `anchor?: CanvasObjectRef` (card discussion thread), `refs: MessageRef[]`, `drafts?: DraftCard[]`, `context?` (what the AI saw: cards, memories, skills) | Stored as the existing `ai_message` type, extended. **Append-only**: never edited; a correction is a new message referencing the old one. |
| `research/message_mark` | `messageIds: string[]`, `mark: 'decision' \| 'question' \| 'task'`, `resultRef: CanvasObjectRef` | A separate record, so messages stay append-only. |
| `research/decision` | `statement: TextValue`, `reasons: Ref[]`, `participants: userId[]`, `status: 'active' \| 'superseded'`, `supersededBy?`, `sourceMessageIds` | Plan §4.3. Superseding requires `supersededBy`; a superseded decision is immutable. |
| `research/draft_card` | Existing Draft Layer shape + `sourceMessageIds` | AI tidy-up results (plan §4.1). Accepting runs the normal create use case; the draft records the decision. |
| `research/conversation_digest` | `focus: TextValue`, `focusSetBy: Actor`, `items: { kind: 'likely_decision' \| 'open_question' \| 'task' \| 'drift' \| 'disagreement'; text; sourceMessageIds; settledKinds? }[]`, `dismissed: { messageId, kind }[]`, `basedOnSeq` (last message `seq` read), `model` | Plan §4.6 (added 2026-12-02). One per conversation, shared. Items are AI output and never count as decisions; confirming one runs the `message_mark` / `decision` use cases. `focus` and `dismissed` are human edits with their own actor; AI updates only replace `items` and `basedOnSeq`. |

`MessageRef` is one of: a card (`CanvasObjectRef`), a source quote (`{ evidenceId }` or `{ workId, page, quote }`), a skill, a memory item.

### 5. Memory, skills and evidence library (schema complete in W2)

| Type | Fields (besides envelope) |
|---|---|
| `research/memory_item` | `layer: 'personal' \| 'team'`, `statement: TextValue`, `sources: Ref[]` (decisions, messages, excerpts, study attempts; **at least one required**), `status: 'proposed' \| 'active' \| 'retired'`, `proposedBy: Actor`, `confirmedBy?: userId`, `confirmedAt?` |
| `research/skill` | `name`, `instructions: TextValue` (plain text), `params: {name, description, required}[]`, `origin: 'builtin' \| 'own' \| 'distilled' \| 'shared'`, `shareScope: 'me' \| 'container' \| 'course' \| 'public'`, `version`, `derivedFrom?: { skillId, version }`, `distilledFrom?: Ref[]` |
| `research/evidence` (existing) | adds `libraryOwner?: userId`, `reusedFrom?: { container, evidenceId }` |

- Personal memory lives in the user's `personal` container with `visibility: 'private'`; it is **never** in a project or course container and so is never visible to members or supervisors.
- Team memory lives in the project container, `visibility: 'shared'`.
- Only `status: 'active'` memory is given to the AI. The AI can create only `proposed` items; activation requires a user write (`confirmedBy` = caller, checked by the server).
- Built-in skills ship as `origin: 'builtin'` records generated from the current P4 roles (sceptic, methods reviewer, outside reader, second reviewer) plus the systematic-review screen. They are read-only and versioned with the app.
- Skills export as plain text with a small front-matter header (name, params, version), kept close to common agent-skill formats; MCP (P6b) lists them read-only.
- The cross-project evidence library is an index, not a copy: reusing an excerpt in another project creates a new `evidence` row with `reusedFrom`, keeping the original verification record and page reference.

### 6. Sync registry (one table for every synced type)

A single TypeScript module `application/sync/registry.ts` declares, per `(namespace, type)`:

```ts
interface SyncRule {
  syncs: boolean;                        // false: never leaves the device
  conflict: 'lww' | 'append-only' | 'locked-text';
  monotonic?: MonotonicRule[];           // e.g. revealedAt set-once, status settled-never-reopens, decision superseded-final
  immutableFields?: string[];            // e.g. createdBy, container, conversationId
  write: WriteRule;                      // who may save / remove
  maxPayloadBytes: number;               // default 256 KiB (today's AI_OP_MAX_BYTES)
  references?: ReferenceRule[];          // referenced ids that must exist in the same container
}

type WriteRule = {
  create: Capability;                    // e.g. 'board.edit', 'conversation.post'
  updateOwn: Capability;
  updateOthers?: Capability;             // absent = only the author may update
  remove: Capability | 'author-only';
  creatorOnlyFields?: string[];          // e.g. brainstorm prompt / reveal
};
```

- The registry is compiled to JSON at build time and shipped to the backend (`backend/lib/sync-registry.json`), so client and server enforce the **same** rules. A test fails if the two copies differ.
- Wire ops become generic: `entity-saved { type, id, payload, baseRev }` and `entity-removed { type, id, baseRev }`. Membership, comment and activity ops keep their current kinds. Legacy kinds (`idea-saved`, `ai-message-appended`, …) are accepted for one release and mapped to the generic form on the server.
- `checkThinkingOp` and `checkAiThreadOp` are re-expressed as registry rules (author-only ideas, managers may group existing ideas, reveal set-once, settled never reopens, author must be caller). Their existing backend tests are kept and run against the registry engine.
- Client: every repository write goes through one `SyncOutbox.recordWrite(type, entity)` call in the repository adapter (not in each use case). The outbox stores the last pushed content hash per entity in the local repository (`sync/state` records), replacing the `localStorage` marks in `thinkingSync.ts`.
- `visibility: 'private'` entities in a project container are never pushed. Private material that should reach the user's other devices goes into the `personal` container.

### 7. Server storage

Changes to `collab_op_log`:

| Column | Purpose |
|---|---|
| `seq BIGINT NOT NULL` | Per-container, gap-free, assigned in the insert transaction (`UPDATE collab_projects SET next_seq = next_seq + 1 … RETURNING`). **The pull cursor becomes `seq`**, fixing the offline-device bug. |
| `received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Server time, used for all ordering and reports. |
| `client_created_at TIMESTAMPTZ` | The client's timestamp, informational only. |
| `actor_user_id UUID NOT NULL` | The authenticated caller. |
| `entity_type`, `entity_id` | For indexing and current-state updates. |
| `payload_sha256 BYTEA NOT NULL` | Hash of the payload bytes. |
| `prev_hash BYTEA NOT NULL`, `hash BYTEA NOT NULL` | Hash chain (below). |
| `payload_json` becomes nullable | So content can be erased on a deletion request without breaking the chain. |

Hash chain, per container:

```
hash(seq) = SHA-256( container_id ‖ seq ‖ prev_hash ‖ kind ‖ entity_type ‖ entity_id
                     ‖ payload_sha256 ‖ actor_user_id ‖ client_id ‖ received_at )
genesis prev_hash = SHA-256("studykit-genesis" ‖ container_id ‖ created_at)
```

- The chain covers the payload **hash**, not the payload, so erasing content (GDPR request, user deletion) keeps the chain verifiable; the report then shows "content removed" for that entry.
- Every pull response includes the head `(seq, hash)`. Clients keep the last head they saw and verify that new entries extend it; a mismatch is shown to the user and logged.
- **Limitation, stated plainly:** a hash chain detects changes made after a head was observed by someone else; it does not stop the operator of a self-hosted server from rewriting the whole chain before anyone sees it. W8 adds checkpoints a supervisor can hold (signed head exported with the contribution record, and optionally periodic heads sent to the supervisor). Contribution records from a server the student operates alone are labelled as such.

New table `collab_entities` (current state):

```
(container_id, entity_type, entity_id) PRIMARY KEY,
payload_json, created_by_user_id, last_actor_user_id, last_seq, deleted BOOLEAN
```

- Updated in the same transaction as the op insert. Registry checks read it (O(1) instead of `findLatestPayload` scans).
- New members bootstrap from a snapshot of `collab_entities` at a `seq`, then pull from that `seq`.

Migration of the existing log: assign `seq` in `(created_at, id)` order, set `actor_user_id` from the membership of the op's `client_id` where known (else the project owner, flagged `actor_inferred`), compute the chain from genesis, and record the migration `seq` in `collab_projects.chain_verified_from`. Integrity is claimed only from that point.

Conflicts by policy:

- `lww`: last accepted `seq` wins; `monotonic` rules can still reject.
- `append-only`: updates and removes are rejected.
- `locked-text` (output statements, card text): if `baseRev` ≠ current `last_seq` and the last writer is someone else, the op is stored, the current state is **not** overwritten, and a `conflict-detected` op (existing kind) is appended referencing both. Both versions appear to the author, who chooses (plan §7.6 offline rule). Nothing is silently overwritten.

### 8. Real-time channel

One WebSocket endpoint, `GET /api/collab/ws` (library: `ws`). Authentication is the first message (`auth { token }`), not a URL query, so tokens never appear in access logs. The connection then sends `subscribe { containerId }` per open container; the server checks membership.

All message types are defined now; later stages only add UI.

| Direction | Type | Payload | Stage used |
|---|---|---|---|
| C→S | `auth` | `{ token }` | W3 |
| C→S | `subscribe` / `unsubscribe` | `{ containerId }` | W3 |
| S→C | `head` | `{ containerId, seq, hash }`: new ops exist; client pulls over HTTP | W3 |
| both | `presence` | `{ containerId, userId, state: 'active' \| 'idle', viewing?: CanvasObjectRef }` | W3 |
| C→S / S→C | `typing` | `{ conversationId \| statementId }` | W3 |
| C→S | `lock-acquire` / `lock-renew` / `lock-release` | `{ resource: { type, id } }` | W4 |
| S→C | `lock-state` | `{ resource, holder?: userId, expiresAt? }` | W4 |
| both | `cursor` | `{ boardId, x, y }`, rate-limited to 10/s | protocol W3, UI after group test |
| both | `ping` / `pong` | — | W3 |
| S→C | `error` | `{ code, message }` | W3 |

- **Writes and reads of data stay on HTTP** (`/push`, `/pull`). The socket only says "there is something new" (`head`) and carries ephemeral state. There is one data path, testable without sockets, and polling remains the fallback when the socket is down (corporate networks, desktop offline).
- Locks: leases of 30 s, renewed while typing, released on blur or disconnect, held in server memory. A lock is a UX guard; the authority on data remains `locked-text` conflict handling (§7), so a lost lock never loses text.
- Presence, typing, cursors and locks are never stored.
- Single server instance is assumed for v0.6. Running several instances later needs a shared pub/sub (e.g. Redis) for `head`, presence and locks; the message contract does not change.

### 9. Roles and capabilities

`collab_memberships.role` CHECK adds `supervisor`:

| Role | Can |
|---|---|
| owner | everything, including members and roles |
| editor | edit board, entities, document; post; manage thinking; confirm team memory; share skills to the container |
| commenter | post in conversation; add own cards and ideas; comment; cannot change others' entities |
| viewer | read shared content |
| **supervisor** (new; label 导师 / 老师) | read shared content and contribution records; comment on cards and links; post in conversation; share skills and assignment packs (W8); **cannot** edit others' content; **never** sees `private` entities or any `personal` container |

New capabilities (added to `permissionMatrix.ts` and the registry): `board.edit`, `conversation.post`, `decision.make`, `memory.team.confirm`, `skill.share`, `contribution.read`, `lock.text`. The permission matrix test enumerates every `(role, capability)` pair, as today.

### 10. Text-field seam

- All long-lived text (card text, statement text, message body, decision statement, memory statement, skill instructions) has type `TextValue`, read and written only through `domain/text.ts`: `readText(value): string`, `writeText(prev, next, actor): TextValue`.
- Today `TextValue` is `{ kind: 'plain'; text: string }`. A future `{ kind: 'crdt'; docId: string }` (plan decision 4, option C) changes this module and the `locked-text` policy, not every call site.
- A lint rule forbids reading `.text` of a `TextValue` outside `domain/text.ts`.

### 11. Export

`exportContainer(containerId)` writes a versioned JSON (`formatVersion`) with every entity, the board, the conversation, decisions, memory and skills that the caller is allowed to see, and the chain head `(seq, hash)` with `chain_verified_from`. Skills also export as plain text. This is the answer to "can we take our data with us", and the base for W8 contribution records.

## Delivery by stage

| Stage | Foundations delivered |
|---|---|
| W1 | `personal` container kind; envelope on new entities; `board/*` types (native allow-list, Dexie); `TextValue` seam and lint rule; repository-level `recordWrite` hook (local only) |
| W2 | Envelope upgrader for existing entities; conversation / message / mark / decision / draft card; memory and skill schema in full; built-in skills; registry module (client side); export |
| W3 | Server: `seq`, `received_at`, `actor_user_id`, hash chain, `collab_entities`, log migration; registry JSON and generic engine (thinking and AI-thread rules ported with their tests); generic `entity-saved/removed`; sync of `claim`, `evidence`, `link`, `decision`, `board/*`, `message*`; WebSocket with all message types; `supervisor` role and capabilities |
| W4 | Locks used by the document editor; `locked-text` conflict UI |
| W7 | Memory proposals and confirmation; skill authoring, distillation and sharing (no schema change) |
| W8 | ADR-006: assignment packs, supervisor views, signed checkpoints (no change to the chain format) |

### W1 data layer: delivered 2026-12-02, with these refinements

| ADR text | As built | Why |
|---|---|---|
| §2 `ContainerKind` gains `personal` | A separate `PersonalContainerRef`; board and later entities take `EntityContainer = ContainerRef \| PersonalContainerRef` (`domain/entityMeta.ts`) | `ContainerRef` drives navigation and always has a mode; a personal container has none. Every existing route and mode switch stays unchanged. |
| §10 a lint rule forbids reading `.text` | `TextValue` is an opaque type: outside `domain/text.ts` it has no `.text`, so a direct read fails `npm run typecheck` (`domain/board.test.ts` holds a `@ts-expect-error` that proves it) | The project has no linter; a type error cannot be turned off by accident. Run-time shape is unchanged (`{ kind: 'plain', text }`). |
| §4 "one board per container" | Board id is derived from the container (`boardIdFor`), and a card's id from the container and its object (`itemIdFor`) | Two devices opening the same empty project offline produce the same board, and placing the same object twice produces the same card, instead of duplicates to merge later. |
| §6 `recordWrite` in each repository adapter | One shared repository (`repositories/boardRepository.ts`) over a small `BoardRecordStore`; web (`dexieBoardRecordStore.ts`, Dexie v14 table `boardRecords`) and desktop (`sqliteBoardRecordStore.ts`, namespace `board`) only store rows. `recordWrite` fires once per stored write, after it is stored, with the actor | Board rules exist once; the same contract test runs against memory, IndexedDB and SQLite. |
| (not in ADR) | Whole-board rules checked on every transaction: one board record, one card per object, free card ⇔ its card, both ends of a link on the board. A write is refused only for problems it introduces; a damaged stored record is kept off the board and reported, not fatal | A half-applied gesture never reaches storage, and one bad row never hides a whole board. |

Not yet done from the W1 row: the Rust allow-list change and its test (`src-tauri/src/ipc.rs`) are written but have not been compiled here (no Rust toolchain on the build machine).

### W3 shared sync and group conversation: delivered 2026-12-04, with these refinements

| ADR text | As built | Why |
|---|---|---|
| §7 hashes as `BYTEA` | Hex `TEXT` (`payload_sha256`, `prev_hash`, `hash`) | Same bytes, readable in SQL and in JSON without encoding at every boundary; the chain check recomputes from text. |
| §7 log migration "chains every op" | Old ops get a chain and an inferred actor (the project owner, flagged `actor_inferred`); `GET /chain` reports `verifiedFrom` = the first op written after the upgrade | The chain over old ops proves only that nothing changed since the upgrade, not who wrote them; saying so is more honest than a full-length claim. |
| §6 thinking and AI-thread rules ported to the registry | Those legacy op kinds keep their existing server checks, now also chained and stamped with the actor; the registry covers every new type | Porting would rewrite rules that already have tests and users for no change in behaviour; done when those kinds move to `entity-saved`. |
| §4 board record synced | `board/board` is not sent | It holds only viewport and lens, which are per person; the board id is derived from the container, so every member already has the same one. |
| §6 `locked-text` conflict emits `conflict-detected` | The server keeps the first version and stores the stale write as `entity-conflict`; the push result returns the kept version; the device shows it and saves its own text as a copy card next to it (`fc_kept_<opId>`) | No text is lost and nothing waits on a UI that is W4; the choosing UI will replace the copy card. |
| §8 real-time channel | One server instance, rooms and locks in memory; the socket only announces `head`, records still travel over HTTP push/pull | Enough for group tests; the channel carries no data that is not also in the log, so a lost message costs only latency. Several instances would need a shared bus (out of scope). |
| (not in ADR) | The client keeps pull cursors in memory: after a reload a device loads `/entities` (with `removed` ids) and pulls from there, then sends its own records the server has never seen | Simpler than persisting cursors per project, and the same path serves a new device and records written before a project was shared. |
| (not in ADR) | Roles are read from the server every 60 s; writes made before the role is known wait, and are then sent or dropped by role | A commenter never sends edits the server would reject; a role change applies within a minute (immediately on the socket). |
| (not in ADR) | A research record removed with no known project is sent to every shared project the user can write to | The research store does not keep a project on deleted rows; the server ignores removals of ids it does not hold. |
| (not in ADR) | Off-topic reminder: three messages in a row sharing no word with the focus (Chinese read as adjacent pairs), group conversations only; the answer is a shared mark, so it is asked once per run | A rule anyone can predict; a model can replace `offTopicGuess` later without changing the UI. |

Not yet done from the W3 row: a manual two-person test in two real browsers, and the cursor UI (left until the group test shows it is wanted).

### W4 writing on the board: delivered 2026-12-04, with these refinements

| ADR / plan text | As built | Why |
|---|---|---|
| Plan §3.3 "expand in place" reuses the writing editor | A new in-place writer (`features/writing/DraftWriter`), lazy-loaded; "More tools" opens the v0.5 `OutputWorkspace` for citation checks and AI drafts | The v0.5 editor is 1,464 lines, English-only and not built around per-paragraph locks; the writer needed both languages and the lock rules from the start. |
| §6 dedicated statement op kinds | Writing types (`research/output`, `output_section`, `output_statement`, `statement_support`, `statement_citation`) are registry rows over the generic `entity-saved` / `entity-removed`; `output_statement` is `locked-text` with `origin` set-once | One more row per type, as §6 intends; set-once keeps every P6a provenance judgement once written. |
| §8 a paragraph lock covers its neighbours for insert and move | Insert and move touch at most the adjacent paragraph and are refused while someone holds either side; no adjacent locks are taken | Fractional orders mean an insert writes only the new paragraph and a move swaps two; holding three locks for a click adds traffic without protecting anything more. Renumbering (1..n) happens only when there is no room between two orders. |
| W3 copy card for `locked-text` conflicts | Paragraphs: the device shows the kept version and stores its own in a local kept-aside list (`studykit.keptAside.v1`); the writer chooses theirs / mine / combine under the lock. Board text cards keep the W3 copy card | The choice belongs where the text is read; a copy card inside a document would break its order. |
| §8 lock lost while typing | The typed text is saved, then the paragraph is let go | The lease race is decided by the server; losing it must not lose words. |
| §9 lock capability | `mayLock(role, type)`: registry types need their update capability (`output.create` for writing), `board/*` needs `board.contribute`, anything else `lock.text`; a role change releases only the locks the new role can no longer hold | A commenter could otherwise hold a paragraph they cannot save. |
| §11 export to Google Docs | Rich text (HTML + plain text) copied to the clipboard; the .docx also opens in Google Docs | Creating the file needs a Google connection the app does not have. |
| §11 .docx | Built in the browser: stored (uncompressed) zip with CRC-32, styles Title / Heading 1 / Bibliography / Hyperlink, DOIs as links; in-text citations by citation-js with page locators | No new dependency; the file is small and opens in Word, Pages, Google Docs and LibreOffice. GB/T 7714 output ignores page locators (citation-js style limitation). |
| Plan §5 section owners | `OutputSection.owner`; assigning creates or updates the to-do card `fc_section_<sectionId>` for that member | The task lives on the board with the other to-dos, one card per section. |
| (not in ADR) | The provenance report adds "written by / last changed by" from author stamps; the report view itself is still English | Shared projects need to see who wrote what; translating the report is separate work. |

Not yet done from the W4 row: the manual two-browser acceptance run.

### W5 group features: delivered 2026-12-04, with these refinements

| ADR / plan text | As built | Why |
|---|---|---|
| Plan §5 "writing alone" areas | A `board/group` with `aloneBy` (immutable) and `revealedAt` (set-once); a card written in it carries `FreeCard.aloneIn` (immutable). Cards sync like any other; `hideUnrevealed(state, me)` leaves other members' cards out of the board, the AI context, the status and snapshots, and counts them per member | As in P5b brainwriting: the aim is to think before seeing others' ideas, not secrecy, so no server-side filtering. |
| Who reveals | The board offers reveal (and removing the area before the reveal) only to the member who started it; the server checks `board.edit` on the group, not the starter | The server rules are per type and role; an editor can still tidy a stale area. Set-once keeps any reveal final. |
| §4 disagreement entity | No new board type: a disagreement card is the ref kind `disagreement` pointing at the P5a record, synced by the legacy thinking sync with its rules (creator fixed, a settled disagreement never reopens, managers are owner and editor). New optional fields: `Disagreement.fromMessages`, `decisionId`; `Position.holderId`, `fromMessages` | Reuses checked rules and history instead of a second copy of the same record; the Rust IPC validates entity types, not ref kinds, so the desktop needed no change. |
| Plan §4.6 status "disagreements" block | Open disagreements on the board, plus guesses from the group conversation: a message in disagreeing words paired with the message it replies to (or the previous member message). "Make a disagreement card" saves verdict `confirmed`; "Not a disagreement" saves `dismissed` | Phrase matching, like the agreement guess; a model can replace `clashGuesses` later without other changes. Only owners and editors raise one, as on the server. |
| Settling | Settling can also make a decision card whose reasons are the disagreement card and the messages its views came from; participants are the members who held views; the disagreement keeps `decisionId` | The record of why something was decided stays linked both ways. |
| Plan §5 meeting agenda | Built from the status and put on the board as an ordinary free card with `mark: 'agenda'`; its "Meeting over" button keeps a snapshot | An agenda the group can edit and cross off needs no new type. |
| Snapshot comparison | `SnapshotPosition` gains `title` and `state`; the comparison reads in words (decided, overturned, changed state, reworded, added, removed, moved count). `headSeq` stays null | Positions alone cannot say what changed for a card since removed; titles are short and the snapshot is never edited. |
| Live cursors | Not built | Left until the two-week group test shows they are wanted (plan §9 W5). |

The manual two-browser acceptance run passed on 2026-12-05. It found three bugs, fixed in `2f9b29a`:
- members were synced only while the collaboration panel was open;
- double-clicking a card made a new card, because the browser sends the double-click to the board after pointer capture;
- a new writing-alone area could be larger than the visible board.

### W6 switch-over and clean-up: delivered 2026-12-05, with these refinements

| ADR / plan text | As built | Why |
|---|---|---|
| Plan §9 W6 "open the new interface by default" | The `v06Board` flag is removed. A project route renders `ProjectView`, which shows the board with a slim project bar and the conversation beside it. The workbench shell is deleted: `features/workbench/`, `ResearchWorkbench`, and the brainstorm, disagreement and agenda editors. | The v0.5 workbench never went to testers, so no fallback is kept. |
| ADR-003 §3 URL ⇄ tabs | The URL is the only state: `#/research/workbench/<id>` is the board, and `?open=<kind>:<id>` names one view opened over it. The view's own parameters (`page`, `point`, `question`, `add`) sit next to `open`. Older links are rewritten in place (`isCanonicalProjectLocation`), and v0.5 tab kinds (`overview`, `brainstorm`, `disagreement`, `agenda`, `board`) open the board. | One view at a time needs no tab state. Old bookmarks keep working. |
| Plan §3.3 "expand in place" | Views that still need a full page open over the board: reader, writing, source report, design, search, library, excerpts and points, the argument, a task, agent access. The board stays mounted underneath with `inert` and `aria-hidden`, and its ⌘K ignores keys there. | Going back keeps the board's place and selection. The board is not reloaded. |
| Plan §8 explorer → drawer + ⌘K | Board ⌘K lists the project places (`BoardActions.places`). `BoardTarget.bring(ref)` lets a view send the user back to a card, placing it first if needed. | Board-side code keeps no knowledge of the routes. |
| Plan §8 overview → the board | The empty-board start state shows one sentence and two actions (add a paper, write your question). The conversation's empty text asks the user to talk the topic over with the AI. `ProjectHome` stays as "project details and members". | Members and invitations, tasks, milestones and design questions have no board home yet. Moving them is separate work. |
| (not in ADR) | `aiContext`, `agenda` and `moderator` are deleted with their last users. The board conversation builds its own context, and the meeting agenda is built from the status (W5). | Only tests imported them after the shell went. |


### W7 memory, skills and the evidence library: delivered 2026-12-05, with these refinements

| ADR text | As built | Why |
|---|---|---|
| §5 personal memory in the user's `personal` container | The personal container is `personal(null, userId)` in the same board repository. The sync registry has no rule for it, so it never goes through project sync. A per-device switch (`studykit.personalMemory.on.v1:<userId>`) turns it off for the AI as a whole. | Plan §7.7 says "this device and this account". Account sync: see the next row. |
| §2 "syncing a personal container is syncing one's own devices, over the same protocol" | Not a `collab_projects` row. Signed in, memory and skills of the personal container go to `personal_shelf` (`/api/me/shelf`), keyed by the signed-in user: no project, member or supervisor can address it. Each record is merged on its own `updatedAt` (later wins); removals are tombstones. The device keeps the version it last agreed on per record, so "removed here" and "new from another device" are told apart. Starts on sign-in (`accountShelfSync`), after local writes (debounced) and every minute. | A container with one member does not need membership, the op log or the hash chain; a separate table keeps it out of every shared-project query by construction. The memory switch stays per device. |
| §5 "activation requires a user write" | "Remember for this project" places the draft and confirms the team memory. "Remember just for me" (`rememberDraftForMe`) records a draft outcome with no result in the project, then writes an active memory in the personal container. Both are one click by a person. | The project learns only that the draft was taken, not what a member keeps for themselves. |
| §5 `sources: Ref[]` | `SourceLink` gains an optional `projectId` for a source in another container. A personal memory from a project's answer points at that answer. | Opening a source must find the project it lives in. |
| Plan §5A.1 "answers show the memories used" | The answer lists each memory by its text, as a link to it on the memory page. The prompt keeps project memory and the asker's own in separate sections. | The model needs to know whose rule it is; the reader needs to see which rule was used. |
| §5 `shareScope`, `derivedFrom` | Sharing copies a personal skill into the project with `origin: 'shared'` and `sharedFrom: { skillId, version }`. Sharing again updates the same copy. A skill I shared shows once in `/` (as mine). | One copy per project per skill. The version tells members when the shared copy is behind. |
| §5 export "small front-matter header" | `skillAsText` writes `name`, `description`, `version` and `params` between `---` lines, then the instructions. `skillFromText` reads it back; text without a header is all instructions. | Close to common agent-skill files. Importing a file into the editor can use it later. |
| §5 MCP lists skills read-only | Not built | The MCP tools read research storage only and have no access to board records. |
| §5 `evidence.reusedFrom: { container, evidenceId }` | `Evidence.reusedFrom: { projectId, evidenceId, verifiedBy?, verifiedAt }`. Reuse always points at the first excerpt in the chain, so it never nests. Reuse adds the work to the project. `libraryOwner` is not stored: the library is "verified excerpts I wrote", computed when listed. | The verification record travels with the copy and is what the reader of a provenance report needs. An owner field would only repeat `createdBy`. |


## Tests required

- Sync: an offline device pushes ops with old client timestamps after others have pulled; every member receives them (regression for the cursor bug).
- Chain: tampering with any column of any stored op, or deleting an op, is detected by verification; erasing a payload is not.
- Registry: client and server registry copies are identical; every ported thinking / AI-thread rule has the same accept / reject outcome as before.
- Visibility: no `private` entity and no `personal` container content appears in any pull, export or supervisor view of another user (property test over random entity sets).
- `locked-text`: two writers with stale `baseRev` never lose text; both versions are offered.
- Channel: with the socket blocked, polling delivers everything; with it, `head` arrives within 1 s on localhost.
- Permission matrix: every `(role, capability)` pair, including `supervisor`.
- Native: allow-list accepts the new pairs and rejects others; a 2 MiB board does not occur because items are separate records.

## Alternatives rejected

- **A whiteboard SDK's store as the source of truth (tldraw, React Flow state).** Two sources of truth for content and position, a second sync model, and a migration if the SDK is dropped. The board engine is in-house (plan §7.5) and stores nothing of its own.
- **CRDT (Yjs / Automerge) for all entities now.** Gives offline merging, but replaces per-op server checks and server-recorded authorship with opaque binary updates; the moat depends on both. Kept as an option for text only, behind the `TextValue` seam.
- **Keep client timestamps as the cursor and fix skew with tolerances.** Cannot be made correct for long-offline devices. Server sequence is simple and exact.
- **Push full data over the socket.** Two data paths to keep consistent and test. `head` plus HTTP pull keeps one.
- **Socket.IO / SSE.** Socket.IO adds a protocol and dependency we do not need; SSE is one-way and locks need client → server messages anyway.
- **Hash the payload itself into the chain.** Would make erasure impossible without breaking verification. Hashing the payload hash keeps both.
- **External timestamping or blockchain anchoring now.** Disproportionate before W0 interviews show supervisors need more than signed checkpoints. Can be added on top of the same chain.
- **Per-family sync code (status quo).** Every new type repeats push, pull, apply and server checks; rules drift between client and server.

## Consequences

- Backend: schema migration for `collab_op_log`, new `collab_entities`, `collab_projects.next_seq` and `chain_verified_from`, `supervisor` role; a `ws` dependency; registry engine replacing per-family checks.
- Rust: allow-list entries for `board/*` and the new `research` types; no new table or IPC command.
- Web: one Dexie version bump; `sync/state` records replace `localStorage` marks.
- The server becomes the authority on order and authorship for shared containers. Solo, local-only projects are unchanged and fully offline; they simply have no chain until shared, and reports say so.
- Backups include `personal` containers. Privacy notes must say that personal memory syncs only to the user's own devices.
- W1–W3 each take longer than in a design that defers these foundations; W4–W8 add UI and rules only.

## Resolved questions (2026-12-02)

1. **Solo desktop users without an account** get a local-only `personal` container, created on first launch. On first sign-in it attaches to the account (its id is kept; the server row is created then) and starts syncing to the user's other devices. Before sign-in it never leaves the device.
2. **Lock lease** is 30 s, renewed while typing, released on blur or disconnect. The value is a server setting, to be tuned after the W3 two-person test; the protocol does not change.
3. **`legacy-thread` conversations are kept indefinitely** as read-only history reachable from ⌘K. No merge into `main`: merging would interleave timelines and rewrite context that shared threads already showed to members.
4. **Team memory confirmed by someone else** may be changed or retired by anyone with `memory.team.confirm` (owner, editor). The change is a new write with `updatedBy`, so who changed it stays on record; commenters and supervisors can propose but not change.
5. **Cursor UI** is decided after the two-week group test (plan W3). The `cursor` message type ships in W3 regardless.
