# AI/LLM Agent Memory Architectures and Memory Management (as of 2026-12-08)

Scope: formation, consolidation, retrieval, forgetting, conflict resolution; systems, benchmarks, commercial products, failure modes. Written for a local-first, cost-sensitive study/research whiteboard app (StudyKit).

Source-confidence key: **[V]** = checked during this research session (fetched page or search result showing it). **[K]** = from the researcher's prior knowledge of the primary paper, with arXiv ID given but **not re-fetched this session**. The report writer should treat [K] numbers as "probably correct, check before quoting." Vendor self-reports are labelled **(vendor claim)**.

---

## 1. Surveys and conceptual frameworks

### Takeaway
CoALA (2023) gives the standard vocabulary: working, episodic, semantic and procedural memory. The 2024 Zhang et al. survey sorts memory into sources, forms and operations. The Dec 2025 "Memory in the Age of AI Agents" survey (Hu, Liu et al.) is now the main reference. It splits memory into Forms (token-level, parametric, latent), Functions and Dynamics (formation, evolution, retrieval), and names "automated memory management" as the main trend.

### Cited Findings
- **CoALA** (Sumers, Yao, Narasimhan, Griffiths, 2023, arXiv:2309.02427) describes agents as having working memory (the current context) plus long-term episodic memory (past experiences), semantic memory (facts about the world and the user) and procedural memory (the LLM weights plus the agent's code and prompts). Actions are internal (retrieve, reason, learn = write to memory) or external (grounding). [K] — https://arxiv.org/abs/2309.02427
- **Zhang et al. 2024**, "A Survey on the Memory Mechanism of LLM-based Agents" (arXiv:2404.13501), covers the sources of memory (inside a trial, across trials, external knowledge), the forms it takes (textual vs parametric) and the operations on it (writing, management, reading). It also covers evaluation, both direct and indirect via tasks. [K] — https://arxiv.org/abs/2404.13501
- **Hu, Liu + 45 authors, "Memory in the Age of AI Agents: A Survey — Forms, Functions and Dynamics"**, arXiv:2512.13564, posted 2025-12-15 and updated 2026-01-13. It separates agent memory from LLM memory, RAG and context engineering. Its three forms are token-level, parametric and latent, with token-level memory split further into flat (1D) and structured forms. Its Dynamics section covers formation, evolution and retrieval. It names the move from hand-designed to "Automated Memory Management" as the key trend. Semantic Scholar shows about 348 citations. The paper list is at github.com/Shichun-Liu/Agent-Memory-Paper-List. [V] — https://arxiv.org/abs/2512.13564 ; https://github.com/Shichun-Liu/Agent-Memory-Paper-List
- Other 2026 surveys seen: "A survey of agent memory in the second half: towards self-evolving and long-horizon agents" (Huang et al., TMLR 2026); "Anatomy of agentic memory" (arXiv:2602.19320); "Memory in the LLM Era: Modular Architectures and Strategies in a Unified Framework" (Wu et al.); "Memory-Centric Continual Learning for AI Agents" (arXiv:2610.29357). [V, titles only, not read] — https://arxiv.org/pdf/2610.29357

### Inferences
- For StudyKit, CoALA's four types map directly onto the app. Working memory is the current whiteboard and chat context. Episodic memory is past study sessions. Semantic memory is facts about the learner and the subject. Procedural memory is skills, templates and prompts. The 2025 survey's "token-level, structured" category, meaning readable text or graph memory, is the only one that fits a local-first, user-inspectable design. Parametric and latent memory need fine-tuning or model internals.

### Gaps
- The 2026 surveys beyond Hu et al. were not read in full. Their taxonomies and conclusions are not summarized here.

---

## 2. Foundational and 2023–2024 systems

### Takeaway
Three early designs still shape almost every later system: Generative Agents' scored retrieval (recency + importance + relevance) with reflection, MemGPT's OS-style paging between a small always-in-context core and searchable archival storage, and MemoryBank's decay-based forgetting.

### Cited Findings
- **Generative Agents** (Park et al., UIST 2023, arXiv:2304.03442) stores every observation in a natural-language "memory stream." The retrieval score is α·recency + β·importance + γ·relevance, with all α, β, γ set to 1 and each term min-max normalized. Recency decays exponentially (factor 0.995 per sandbox hour since last access). Importance is an LLM rating from 1 to 10 given at write time. Relevance is embedding cosine similarity to the query. A **reflection** step runs when the summed importance of recent events passes a threshold (150 in the paper). It asks salient high-level questions, retrieves evidence, and writes "insights" that cite their source memories, which builds reflection trees. In the ablation, the full architecture (observation + planning + reflection) gave the most believable behaviour, and removing reflection hurt it. [K] — https://arxiv.org/abs/2304.03442
- **MemGPT** (Packer et al., 2023, arXiv:2310.08560) treats the context window like RAM. Main context holds the system prompt, editable "core memory" and a FIFO message queue. External context is recall storage (searchable message history) and archival storage (a vector DB). The LLM pages data in and out with function calls, and a memory-pressure warning triggers summarization and eviction. [K] — https://arxiv.org/abs/2310.08560
- **Letta** (the productized MemGPT) has three tiers: core (always visible), recall (conversation history) and archival (external). Core memory is labelled, described, character-limited "memory blocks" pinned in context and edited with `memory_replace`, `memory_insert` and `memory_rethink`. The docs recommend under 20 blocks per agent and under 50k chars per block. Archival entries are capped at 300 tokens each with no limit on count, and archival is backed by Postgres + pgvector when self-hosted. The docs advise putting small data straight into blocks and using archival only for larger data. [V] — https://docs.letta.com/guides/core-concepts/memory/context-hierarchy/
- **Letta sleep-time agents** run in the background between conversations. They consolidate fragmented memories, find patterns, deduplicate and reorganize blocks, and archive or prune outdated information. The recommended pattern is that the primary agent writes raw notes and the sleep-time agent refines them via `rethink`. The feature was formerly the `enable_sleeptime` flag and is called "dreaming" in Letta Code. Letta has also added **MemFS**, a git-backed memory filesystem. (Sources: community forum and secondary pages; the official sleeptime doc URL was not fetched.) [V, secondary] — https://forum.letta.com/t/sleeptime-agents-for-memory-consolidation-best-practices-guide/154 ; https://aiagentmemory.org/articles/letta-ai-guide/
- **Sleep-time compute** (Lin et al., 2025, arXiv:2504.13171) has the model "think" offline about a context before queries arrive. It cut test-time compute about **5×** at equal accuracy on Stateful GSM-Symbolic and Stateful AIME. Scaling sleep-time compute raised accuracy by up to **13%** and **18%** respectively. Average cost per query fell **2.5×** when several related queries share a context. The gains correlate with **query predictability**. [V] — https://arxiv.org/abs/2504.13171
- **MemoryBank** (Zhong et al., 2023, arXiv:2305.10250; SiliconFriend) stores conversations, event summaries and a user portrait. Forgetting follows the Ebbinghaus curve R = e^(−t/S). Memory strength S goes up and t resets each time a memory is recalled, so frequently used memories last longer. [K] — https://arxiv.org/abs/2305.10250
- **RAPTOR** (Sarthi et al., ICLR 2024, arXiv:2401.18059) clusters chunks recursively (GMM over embeddings) and summarizes each cluster into a tree. Retrieval can pull from any level, which supports both detail questions and thematic ones. The paper reports about **+20% absolute accuracy on QuALITY** with GPT-4. [K] — https://arxiv.org/abs/2401.18059

### Inferences
- The Generative Agents scoring formula is cheap: one LLM call per memory at write time for importance, plus embeddings. It runs fully on-device with a small local embedding model, which makes it a good default ranking function for a local-first app.
- Sleep-time / background consolidation is the natural place to spend LLM budget in a cost-sensitive app. It can run in batches, use cheaper models, and skip the latency-critical turn. Its payoff depends on query predictability, and study workflows (reviewing the same course material) are fairly predictable.

### Gaps
- Letta's official sleep-time doc was not fetched. I found no independent benchmark of Letta sleep-time agents on LoCoMo or LongMemEval.

---

## 3. 2025–2026 memory systems (formation, consolidation, conflict resolution)

### Takeaway
Most production systems converge on one write pipeline. An LLM extracts atomic facts, compares them with similar existing memories, and then chooses **ADD / UPDATE / DELETE / NOOP** (Mem0, Memory-R1). Some systems add a graph layer with time validity (Zep/Graphiti) or linking and "evolution" of notes (A-MEM). Newer work trains the memory manager with RL (Memory-R1, Mem-α) or splits memory into typed stores (MIRIX, MemoryOS).

### Cited Findings
- **Mem0** (Chhikara et al., 2025, arXiv:2504.19413) runs two phases. Extraction pulls candidate facts from the latest exchange plus a rolling summary. Update retrieves the top similar memories and has the LLM choose ADD / UPDATE / DELETE / NOOP. **Mem0g** adds a graph store of entities and relations. The paper claims **26% relative improvement in LLM-as-a-Judge over OpenAI memory** on LoCoMo, with Mem0g about 2% higher overall than base Mem0. Against full-context it reports **91% lower p95 latency** and **>90% token-cost savings**. [V abstract] — https://arxiv.org/abs/2504.19413
  - Paper-table figures [K]: J score ≈ 66.9% for Mem0, ≈ 68.4% for Mem0g, ≈ 52.9% for OpenAI memory, and ≈ 72.9% for full-context. **Full-context scored higher than Mem0 but cost far more in latency and tokens**: p95 ≈ 17 s vs ≈ 1.4 s, and ≈ 26k vs ≈ 7k tokens per conversation. The 66.9% and 52.9% figures are confirmed by a secondary source. [V] — https://memnode.dev/articles/agent-memory-benchmarks-2026-real-numbers
- **Zep / Graphiti** (Rasmussen et al., 2025, arXiv:2501.13956) is a temporally-aware knowledge-graph engine. Zep reports **94.8% vs 93.4%** against MemGPT on DMR, **up to 18.5% accuracy improvement** on LongMemEval, and about **90% latency reduction** vs a full-context baseline. [V abstract] — https://arxiv.org/abs/2501.13956
  - Design [K]: the graph is **bi-temporal**. Each edge has valid_at/invalid_at (when the fact was true in the world) plus created_at/expired_at (when the system learned or retired it). A new contradicting fact **invalidates** the old edge by setting its end time rather than deleting it, so the history can still be queried. There are three subgraphs: episodes (raw messages), semantic entities/edges, and communities. Retrieval is hybrid: cosine + BM25 + graph BFS, then reranking.
- **A-MEM** (Xu et al., 2025, arXiv:2502.12110) is Zettelkasten-style agentic memory. Each new note gets LLM-generated keywords, tags, a context description and an embedding. The LLM then links it to related existing notes and can trigger **memory evolution**, which updates the context and tags of linked older notes. The paper reports a LoCoMo multi-hop ROUGE-L of 27.23 with Qwen2.5 vs 4.68 for the LoCoMo baseline and 2.81 for ReadAgent, and claims lower token cost. [V via search snippet] — https://arxiv.org/pdf/2502.12110
  - An independent table in the MIRIX paper puts A-Mem far below newer systems on LoCoMo LLM-judge scores (row ≈ 39.8 / 18.9 / 54.1 / 49.9 / 48.4; the last value is probably overall). [V snippet, column labels uncertain] — https://arxiv.org/pdf/2507.07957
- **MIRIX** (Wang & Chen, 2025, arXiv:2507.07957) is a multi-agent memory system with six typed stores: Core, Episodic, Semantic, Procedural, Resource and Knowledge Vault (sensitive data). It claims **85.4% on LoCoMo** (LLM judge). On its ScreenshotVQA benchmark it reports **+35% vs a RAG baseline with 99.9% less storage**. (paper's own claim) [V] — https://arxiv.org/pdf/2507.07957
  - Independent check: the MemoryAgentBench paper (ICLR 2026) tested MIRIX as an "agentic memory agent." Its overall score rose from 26.2 to 37.7 with a GPT-4.1-mini backbone. The authors note that a stronger backbone gives large gains, and that on one doc-QA task MIRIX was cheaper ($0.016) than raw long-context ($0.043) while scoring higher. [V snippet] — https://proceedings.iclr.cc/paper_files/paper/2026/file/fd1eff9dd295df50a41f2521942fa31d-Paper-Conference.pdf
- **Memory-R1** (arXiv:2508.19828) has two agents. A Memory Manager chooses ADD / UPDATE / DELETE / NOOP, and an Answer Agent filters retrieved memories before answering. Both are trained with PPO/GRPO using a reward from downstream QA correctness. With **only 152 LoCoMo QA pairs** on LLaMA-3.1-8B it beats baselines on F1, BLEU and LLM-judge, and it transfers zero-shot to MSC and LongMemEval across 3B–14B models. Caveat raised by DeltaMem (arXiv:2604.01560): Memory-R1 trains on LoCoMo, unlike the training-free baselines it is compared against. [V] — https://arxiv.org/abs/2508.19828 ; https://arxiv.org/pdf/2604.01560
- **MemoryOS** (Kang et al., EMNLP 2025, arXiv:2506.06326) uses short-, mid- and long-term tiers. Mid-term segments are promoted to long-term persona memory by a "heat" score built from visit count, recency and interaction length. It reports about **+49% F1 and +46% BLEU-1 on LoCoMo with GPT-4o-mini** (vs its baselines). [K — not verified this session]
- **Mem-α** (arXiv:2509.25911) uses RL to learn memory construction. It skipped the conflict-resolution evaluation because "existing datasets … remain predominantly synthetic." [V] — https://arxiv.org/pdf/2509.25911
- **HippoRAG** (Gutiérrez et al., NeurIPS 2024, arXiv:2405.14831) is modelled on hippocampal indexing theory. An LLM performs OpenIE to build a schemaless KG (the "neocortex/index"), and retrieval seeds **Personalized PageRank** from query entities. It reports up to ~20% gains on multi-hop QA, and single-step retrieval that is 10–30× cheaper and 6–13× faster than iterative IRCoT with comparable or better results. [K] — https://arxiv.org/abs/2405.14831
- **HippoRAG 2** (arXiv:2502.14802, "From RAG to Memory") adds deeper passage integration (passages become graph nodes) and more effective online LLM use (recognition-memory filtering of triples). It claims **+7% on associative-memory tasks over the SOTA embedding model** without losing factual recall or sense-making, which other structured RAG methods (e.g. GraphRAG, RAPTOR) were found to degrade. [V] — https://arxiv.org/abs/2502.14802
- **LangMem** (LangChain, Feb 2025) separates semantic memory (facts, as "collections" or a single "profile" document), episodic memory (past experiences / few-shot examples) and procedural memory (the system prompt, refined by a prompt optimizer). It offers **hot-path** tools, where the agent saves memory during the conversation, and a **background memory manager** that extracts and consolidates after a conversation goes idle. [K] — https://langchain-ai.github.io/langmem/
- Other 2026 systems seen in searches but not evaluated here: EverMemOS (arXiv:2601.02163; LongMemEval 83.0%), MemOS (arXiv:2507.03724), Memori (arXiv:2603.19935), MemMachine (arXiv:2604.04853), DeltaMem, CMI-Mem (arXiv:2607.20553), and Mastra "Observational Memory." [V titles / numbers via search] — https://arxiv.org/pdf/2507.03724 ; https://mastra.ai/research/observational-memory

### Inferences
- The ADD/UPDATE/DELETE/NOOP loop costs at least one or two LLM calls per write (extract, then decide). Batching it into background/idle consolidation (LangMem background mode, Letta sleep-time) is the usual way to control cost.
- Of the conflict-resolution strategies, Graphiti-style **invalidate-don't-delete** with timestamps suits a study app best. Learners revise their understanding, and keeping the history ("you used to think X, now Y") is useful for teaching and keeps an audit trail.
- A-MEM-style linking is close to how a whiteboard already works: notes, links, backlinks. A memory system can reuse the user's own explicit links instead of inferring a graph with an LLM, which saves cost.

### Gaps
- MemoryOS numbers are not verified. No independent, apples-to-apples comparison of A-MEM vs Mem0 vs Zep vs MIRIX on one harness with one answer model was found, apart from the conflicting third-party tables in Section 5.

---

## 4. Commercial assistants: ChatGPT, Claude, Gemini

### Takeaway
All three have moved to a mix of (a) explicit, user-editable memories or summary, (b) implicit retrieval over past chats, and (c) background synthesis ("Dreaming" at OpenAI from June 2026; Claude processes memory updates daily). They compete on **user control**: view/edit/delete, a temporary or incognito mode, **scoping** (Claude's per-project memory), and **attribution** (ChatGPT shows which memory or chat shaped an answer). Anthropic's API offers memory as a **client-side file directory** the model edits with tools, with no hosted vector store.

### Cited Findings
- **ChatGPT, April 10, 2025:** "saved memories" are an explicit list the user can view, edit and delete, with a shared cap of roughly 24k words. "Reference chat history" is implicit, has no visible cap and can't be pruned per entry, only toggled. A temporary chat neither uses nor creates memories. Memory is separate from the model-training setting. On Business plans, admins can disable memory workspace-wide. (Third-party guides citing OpenAI release notes / FAQ.) [V secondary] — https://memx.app/blog/chatgpt-reference-chat-history-vs-saved-memories/ ; https://www.ai-toolbox.co/chatgpt-management-and-productivity/how-to-manage-chatgpt-memory-2026
- **ChatGPT, Jan 15, 2026:** chat-history retrieval got more reliable, and past chats used now appear as sources. **June 4, 2026:** "Dreaming" reviews past conversations asynchronously and synthesizes memory, including from files and connected apps. It keeps an editable **memory summary** and replaces the two toggles with one control. Answers can show which memory, chat, file or email shaped them, and the user can correct or delete it or mark it relevant / not relevant. Deleting a chat does not delete memories derived from it. (Secondary sources; not confirmed on OpenAI's own pages this session.) [V secondary] — https://www.ai-toolbox.co/chatgpt-management-and-productivity/how-to-manage-chatgpt-memory-2026 ; https://past.dev/blog/chatgpt-memory
- **Claude app:** memory reached Team/Enterprise on 2025-09-11, together with **incognito chats** for all users. It reached Max and then Pro on 2025-10-23 with **project-scoped memory** ("each project maintains its own focused context"). Inside a project, Claude uses that project's memory plus account-level memory but never another project's, and "Use account memory" can be switched off per project for full isolation. Memory updates are processed about once a day. Imports from other assistants do not overwrite existing memory. Free-plan access and imports reportedly arrived 2026-03-02 (wiki/third-party, not official). [V] — https://x.com/claudeai/status/1981407198665462127 ; https://claude.com/blog/memory ; https://www.cognee.ai/claude-memory
- **Claude API memory tool** (`memory_20250818`, launched with Sonnet 4.5 on 2025-09-29) is a **client-side** tool with view/create/str_replace/insert/delete/rename commands under `/memories`. The developer maps that path to their own storage, and Anthropic does not host the files. When the tool is enabled, a system-prompt protocol tells Claude to check memory first and "assume interruption." It does **no retrieval or ranking**: the model decides which files to open. **Context editing** automatically clears stale tool results near the context limit and warns the model first, so it can save important information to memory. Anthropic reports a **39% improvement over baseline** from memory + context editing combined on its internal agentic-search eval (vendor claim). The SDK has `BetaLocalFilesystemMemoryTool` and an abstract class for custom backends such as SQLite. [V] — https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool ; https://claude.com/resources/articles/context-management
- Claude Code memory is a separate system: CLAUDE.md files plus an auto-memory directory `~/.claude/projects/<project>/memory/` that stays on the machine. [V secondary] — https://dev.to/yukihirokimura/claude-does-not-have-one-memory-system-a-map-of-chat-claude-code-and-the-api-1g8j
- **Gemini:** "Personal context / your past chats with Gemini" launched 2025-08-13, **on by default**. It was renamed "Memory" in March 2026, with import from other assistants. By Dec 2026 it sits under **Personal Intelligence**, with a Memory switch, an editable **Memory summary**, "Instructions for Gemini" (the former Saved info) and Connected Apps (Gmail, Photos, Search, YouTube). A per-chat toggle can turn personalization off. Memory needs users to be 18+ with Keep Activity on, and is not used in Gems or Live. Turning memory off does not delete what was learned; the user must delete the source chats. Temporary chats don't affect memory. [V, mostly secondary; official Android help page] — https://support.google.com/gemini/answer/16598469 ; https://www.maximem.ai/blog/gemini-memory

### Inferences
- Design patterns StudyKit could adopt:
  1. A visible, editable memory list or summary as the single source of truth.
  2. Per-project (per-whiteboard / per-course) scoping, with optional global memory, as Claude does.
  3. An incognito / "don't remember" mode.
  4. Attribution ("used memory: …") with one-click correct or delete, as ChatGPT does.
  5. Plain files as storage, as the Claude memory tool and Claude Code do. This fits local-first well: inspectable, diffable, syncable and portable.
- Gemini's default-on memory and the gap between turning memory off and deleting it are anti-patterns for user trust.

### Gaps
- OpenAI's and Google's own help/release pages were not fetched directly. The details of "Dreaming" come from secondary sources. No published accuracy numbers for ChatGPT's 2026 memory were found beyond the older 52.9% LoCoMo figure (Mem0 paper, vendor-run).

---

## 5. Benchmarks and what empirically works

### Takeaway
LoCoMo and LongMemEval are the de facto benchmarks. Both are now **saturated and contested**. Vendor LongMemEval-S scores cluster at 92–96%, but they depend heavily on the answer model, and the LoCoMo numbers for Mem0 vs Zep are in public dispute. Results that do hold across sources:
- **Fact-level / session decomposition, time-aware indexing and good top-k retrieval** help a lot.
- **Full-context is a strong accuracy ceiling but expensive**.
- **Multi-session reasoning and conflict resolution / knowledge updates remain the weakest abilities**. Multi-hop conflict resolution scores were in single digits in MemoryAgentBench.

### Cited Findings
- **LoCoMo** (Maharana et al., ACL 2024, arXiv:2402.17753) has very long dialogues: about 300 turns and about 9k tokens on average, over up to 35 sessions. QA categories are single-hop, multi-hop, temporal, open-domain and adversarial. [K] — https://arxiv.org/abs/2402.17753 The standard protocol uses 1,540 questions and **excludes the adversarial category**. [V] — https://atlan.com/know/zep-vs-mem0/
- **LongMemEval** (Wu et al., ICLR 2025, arXiv:2410.10813) has 500 questions testing **information extraction, multi-session reasoning, temporal reasoning, knowledge updates and abstention**. Commercial assistants and long-context LLMs showed about a **30% accuracy drop** over sustained interactions. It proposes **session decomposition** (finer-grained values), **fact-augmented key expansion** (index each item under extracted facts) and **time-aware query expansion** (narrow the search by time range), which "greatly improve both memory recall and downstream QA." [V] — https://arxiv.org/abs/2410.10813
- **MemoryAgentBench** (Hu et al., arXiv:2507.05257, ICLR 2026) tests Accurate Retrieval, Test-Time Learning, Long-Range Understanding and Conflict Resolution (later renamed "Selective Forgetting"; FactConsolidation sets). Its findings:
  - RAG beats long-context on retrieval, but **long-context wins on test-time learning and long-range understanding**.
  - Raising top-k from 2 to 10 lifted BM25 from 49.5% to 61% on retrieval but did little for learning.
  - **Single-hop conflict resolution ≈ 60% with GPT-4o; multi-hop ≤ 7% for all methods.**
  [V] — https://huggingface.co/papers/2507.05257
  - Critique (arXiv:2610.09193, Oct 2026): a frozen "last-write-wins" rule scores **80.25%** on the conflict sets with no learning. The low agent scores therefore reflect retrieval and composition failures rather than how hard the task is. An independent replication also warns the official substring metric is permissive: single-hop scored 65–69% on substring match vs 25% on strict exact match. [V] — https://arxiv.org/pdf/2610.09193 ; https://github.com/thomasfevre/agent-memory-bench
- **Mem0 vs Zep LoCoMo dispute:**
  - Zep claimed 84%. Mem0 said Zep had included the adversarial category and corrected the figure to 58.44%. Zep countered that Mem0 misconfigured it and put the corrected figure at 75.14%. ByteRover's independent test gave Zep about 75.1%.
  - 2026 self-reports: Zep 94.7% LoCoMo / 71.2% LongMemEval; Mem0 92.5% LoCoMo / 94.4% LongMemEval.
  [V] — https://atlan.com/know/zep-vs-mem0/
  - Third-party re-runs differ widely. The Memori paper (citing Du et al. 2025) gives Zep 79.09%, LangMem 78.05%, Mem0 62.47%, with **full-context 87.52%** as the ceiling. MemStrata measured "frozen Zep" at 59.3–62.5% on LoCoMo-1540. [V] — https://arxiv.org/pdf/2603.19935 ; https://arxiv.org/pdf/2610.05343
- **LongMemEval 2026 vendor scores (all self-reported):**
  - 95.4% to 95.6%: Synap (Oct 2026), Agent Zero Memory and OMEGA (GPT-4.1, Feb 2026).
  - 94.4% to 94.87%: Mastra Observational Memory (gpt-5-mini), Hindsight (94.6%) and Mem0 (94.4%, GPT-5 as answerer and judge, top-200 retrieval).
  - Lower: Supermemory 85.2%, Emergence about 86%, EverMemOS 83.0% (academic), Zep 71.2% (gpt-4o).
  - **Mastra drops from 94.87% to 84.23% when the answer model changes from gpt-5-mini to gpt-4o** (the benchmark's official model). Answer-model choice alone moves scores by about 10 points.
  - Multi-session is the lowest category for almost every vendor.
  [V] — https://www.sentra.app/articles/longmemeval-benchmark ; https://mastra.ai/research/observational-memory ; https://www.maximem.ai/blog/synap-number-one-longmemeval
- A local-model result: MemStrata reports **95% on LongMemEval-500 and 90.91% on LoCoMo-1540 with a local Qwen 27B Q4 reader**. This is a self-reported preprint, but it suggests competitive scores do not need frontier APIs. [V title only] — https://arxiv.org/pdf/2610.05343
- **What benchmarks don't measure:** production cost per recall, behaviour over hundreds or thousands of sessions, memory drift, correction/lineage, poisoning resistance and tenant isolation. "None of the published memory benchmarks include adversarial test cases." [V] — https://memnode.dev/articles/agent-memory-benchmarks-2026-real-numbers
- Newer benchmarks seen: MemoryArena (arXiv:2602.16313, interdependent multi-session agentic tasks), BEAM, MemoryBench (arXiv:2510.17281), "Connecting the Dots" reflective memory (arXiv:2606.01223), and "Harness the Memory" memory-substrate evaluation (arXiv:2608.15008). [V titles only] — https://arxiv.org/pdf/2602.16313

### Inferences
- **Full-context vs retrieval:** across Mem0's own paper, the Memori/Du et al. table and MemoryAgentBench, full-context is at or near the top for accuracy on LoCoMo-scale histories (about 9k–26k tokens). It loses on latency and cost, and fails once history goes past the window. For StudyKit this suggests a tiered approach: (1) put the current whiteboard and a compact profile/summary in context; (2) retrieve over older sessions only when the total exceeds a budget. Prompt caching of the stable prefix lowers the cost of the in-context part further.
- The techniques with the best cross-source support are cheap and work locally:
  - decomposition into atomic facts or rounds;
  - storing timestamps and expanding queries by time;
  - hybrid BM25 + embedding retrieval with a reasonable top-k;
  - a last-write-wins / invalidation rule for updates.
  Heavy LLM graph construction (GraphRAG-style) has weaker, more disputed evidence.
- Vendor leaderboard numbers should not drive the choice. Answer-model swaps alone shift scores about 10 points.

### Gaps
- No independent, single-harness leaderboard with cost-per-query figures was found. BEAM was not researched. No benchmark specific to learning or study contexts was found, i.e. memory of a learner's misconceptions or mastery over time.

---

## 6. Known failure modes

### Takeaway
The recurring failures are:
- **bloat and redundancy** (memories accumulate without consolidation);
- **stale or contradictory facts** (knowledge-update and conflict tasks are the weakest scores);
- **hallucinated or over-generalized memories** from LLM extraction and reflection;
- **privacy and scope leakage** across contexts;
- **over-personalization / sycophancy**;
- **persistent prompt injection**, where untrusted content gets written into memory and influences later sessions.
User-visible, editable, scoped memory with provenance is the main mitigation that products have converged on.

### Cited Findings
- **Stale/contradictory facts:** multi-hop conflict resolution scores ≤ 7% for all methods and single-hop is about 60% with GPT-4o (MemoryAgentBench). [V] — https://huggingface.co/papers/2507.05257 The weakness looks like retrieval/composition failure more than reasoning: a last-write resolver gets 80%. [V] — https://arxiv.org/pdf/2610.09193
- **Multi-session reasoning** is the weakest LongMemEval category for nearly every system. [V] — https://www.sentra.app/articles/longmemeval-benchmark
- **Bloat:** Letta caps block size and count and uses sleep-time agents to deduplicate, archive and prune. ChatGPT caps saved memories at about 24k words. These limits reflect the cost of unbounded growth. [V] — https://docs.letta.com/guides/core-concepts/memory/context-hierarchy/ ; https://memx.app/blog/chatgpt-reference-chat-history-vs-saved-memories/
- **Scope leakage controls:** Claude isolates project memory by design and offers incognito. ChatGPT temporary chats and Gemini per-chat toggles exist for the same reason. [V] — https://claude.com/blog/memory ; https://support.google.com/gemini/answer/16598469
- **Deletion semantics:** in both ChatGPT and Gemini, deleting a chat or turning memory off does not remove memories already derived from it. Users must delete them separately, which is a known source of confusion. [V secondary] — https://past.dev/blog/chatgpt-memory ; https://www.maximem.ai/blog/gemini-memory
- **Memory as an injection vector** [K, not re-verified this session]:
  - Rehberger's 2024 "SpAIware" report showed that indirect prompt injection from a web page or document could write persistent instructions into ChatGPT memory, which then affected later chats. OpenAI patched the exfiltration path. https://embracethered.com/blog/posts/2024/chatgpt-macos-app-persistent-data-exfiltration/
  - AgentPoison (Chen et al., NeurIPS 2024, arXiv:2407.12784) poisoned agent memory and RAG stores.
  - MINJA (Dong et al., 2025, arXiv:2503.03704) showed injection into agent memory through ordinary query interactions alone.
- **Hallucinated memories:** reflection and summarization layers (Generative Agents reflection, RAPTOR summaries, A-MEM evolution) rewrite stored content with an LLM. Generative Agents linked reflections to their source memories by citation, which is a provenance mitigation. [K] — https://arxiv.org/abs/2304.03442 MemMachine ("ground-truth-preserving") and MemStrata ("source-aware" grading) are 2026 responses that keep raw episodes alongside derived facts. [V titles] — https://arxiv.org/pdf/2604.04853 ; https://arxiv.org/pdf/2610.05343

### Inferences
- Mitigations for StudyKit:
  1. Keep raw episodes (session logs, board snapshots) as ground truth, and keep derived facts or summaries **with source links**.
  2. Invalidate rather than delete, using timestamps.
  3. Only write memory from trusted sources (the user's own input). Treat content from imported PDFs and web clips as untrusted, and never let it write procedural memory (instructions) without user confirmation.
  4. Scope memory per board/course by default.
  5. Show memory attribution in the UI.
  6. Run background consolidation with caps and dedup.
- This fits the user's existing preference that StudyKit feel like a free, simple tool rather than a mentor. Memory should quietly support recall and continuity, not produce unsolicited "I noticed you…" personalization.

### Gaps
- A live search on memory-poisoning research was blocked during this session, so the attack citations above are [K] and should be verified before quoting.
- No primary empirical study was found (or searched) quantifying sycophancy or over-personalization caused by memory. Treat it as a widely discussed but uncited risk here.
- No data on how often memory writes are hallucinated in production systems.
