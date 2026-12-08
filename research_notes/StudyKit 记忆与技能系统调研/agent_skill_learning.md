# Procedural Memory and Skill Learning for LLM Agents (as of Dec 2026)

Notes compiled 2026-12-08. Verification level is marked per source:
- [V] = abstract or page fetched and read directly (arXiv API, agentskills.io, Anthropic/Claude Code docs, arXiv HTML).
- [S] = taken from a search-engine summary only, not opened. Treat numbers marked [S] as needing a check before they are quoted in a published report.
Many 2026 arXiv IDs (26xx.xxxxx) are recent preprints, mostly not peer reviewed.

---

## 1. Research skill-library designs and their evidence (Voyager, ExpeL, Reflexion, AWM, SkillWeaver, ASI, Synapse, LEGO-Prover, CREATOR/LATM, TroVE, Dynamic Cheatsheet, ACE, DSPy/GEPA, TextGrad, OPRO)

### Takeaway
Most research systems share one loop: collect experience, induce a candidate skill (code, workflow text, or insight), check it (execution or self-verification), store it with an index (embedding or description), retrieve it at use time, and occasionally trim or refine the library. The strongest gains come when a verification gate exists. Libraries that are rewritten wholesale ("context collapse") or never trimmed tend to get worse.

### Cited Findings
**Executable-code skill libraries**
- **Voyager** (Wang et al., arXiv 2305.16291, May 2023) has three parts: an automatic curriculum, an "ever-growing skill library of executable code for storing and retrieving complex behaviors", and iterative prompting that uses environment feedback, execution errors and self-verification. Results in Minecraft: 3.3x more unique items, 2.3x longer distances, and tech-tree milestones up to 15.3x faster than prior SOTA. The library carries over to a new world. No fine-tuning (black-box GPT-4) — [V] [arXiv 2305.16291](https://arxiv.org/abs/2305.16291). (Skills are indexed by an embedding of an LLM-generated description of each program and retrieved by similarity. This comes from the paper body/known design, not the abstract.)
- **LEGO-Prover** (Wang et al., arXiv 2310.00656, Oct 2023; ICLR 2024) keeps a growing library of verified lemmas as skills and evolves them by prompting. It generated more than 20,000 skills. miniF2F-valid went from 48.0% to 57.0% and test from 45.5% to 47.1%. In the ablation, the added skills raised success from 47.1% to 50.4% — [V] [arXiv 2310.00656](https://arxiv.org/abs/2310.00656).
- **CREATOR** (Qian et al., arXiv 2305.14318, May 2023) has LLMs create their own tools (docs plus code) and separates abstract tool creation from concrete execution. It beats CoT, PoT and tool-use baselines on MATH and TabMWP — [V] [arXiv 2305.14318](https://arxiv.org/abs/2305.14318).
- **LATM, "LLMs as Tool Makers"** (Cai et al., arXiv 2305.17126, May 2023): a strong model (GPT-4) makes tools and a cheaper model (GPT-3.5) uses them. It matches GPT-4-for-both performance at much lower cost. Tools are cached as a "functional cache" for recurring request types — [V] [arXiv 2305.17126](https://arxiv.org/abs/2305.17126).
- **TroVE** (Wang, Neubig, Fried, arXiv 2401.12869, Jan 2024) builds a toolbox by "generating via using, growing, and periodically trimming". Across 11 datasets it gets higher accuracy and simpler solutions with **79–98% smaller toolboxes**, and human verification is **31% faster and 13% more accurate** — [V] [arXiv 2401.12869](https://arxiv.org/abs/2401.12869). This is the clearest early evidence that pruning is a feature, not a loss.
- **SkillWeaver** (Zheng et al., arXiv 2504.07079, Apr 2025, OSU) lets web agents explore a site, propose skills, practice them, and distill them into Python APIs that are then tested and debugged. It reports +31.8% relative success on WebArena and +39.8% on real sites. APIs from strong agents improve weaker agents by up to 54.3%. Compositional APIs emerge over iterations — [S] [arXiv 2504.07079](https://arxiv.org/abs/2504.07079), [project](https://osu-nlp-group.github.io/SkillWeaver/).
- **ASI, Agent Skill Induction / "Inducing Programmatic Skills for Agentic Tasks"** (Wang, Gandhi, Neubig, Fried; COLM 2025; arXiv Apr 2025) turns successful episodes into Python functions. A skill is kept **only if the agent can re-solve the inducing task using it** (a verification gate). On WebArena it scores 11.3% higher than AWM (text workflows) and is 10.7–15.3% more efficient. Skills transfer across sites but some need refinement — [S] [OpenReview](https://openreview.net/pdf?id=lsAY6fWsog).

**Text workflows, trajectories and insights**
- **Agent Workflow Memory (AWM)** (Wang, Mao, Fried, Neubig, arXiv 2409.07429, Sep 2024; ICML 2025) induces reusable "workflows" (text routines) offline or online and feeds them in selectively. It reports +24.6% relative success on Mind2Web and +51.1% on WebArena with fewer steps. Online AWM beats baselines by 8.9–14.0 points as the train/test gap widens — [V] [arXiv 2409.07429](https://arxiv.org/abs/2409.07429).
- **Synapse** (Zheng et al., arXiv 2306.07863, Jun 2023; ICLR 2024) uses state abstraction, "trajectory-as-exemplar" prompting, and an exemplar memory retrieved by embedding similarity. It reaches 99.2% on MiniWoB++ with demos from 48 of 64 tasks and +56% relative step success on Mind2Web — [V] [arXiv 2306.07863](https://arxiv.org/abs/2306.07863).
- **ExpeL** (Zhao et al., arXiv 2308.10144, Aug 2023; AAAI 2024) gathers experiences on training tasks and extracts natural-language insights. At inference it recalls both the insights and similar past trajectories. Performance improves consistently as experience accumulates, with no weight updates — [V] [arXiv 2308.10144](https://arxiv.org/abs/2308.10144).
- **Reflexion** (Shinn et al., arXiv 2303.11366, Mar 2023; NeurIPS 2023) has the agent reflect verbally on feedback and store the reflections in an episodic buffer. HumanEval pass@1 reaches 91% vs. 80% for GPT-4 — [V] [arXiv 2303.11366](https://arxiv.org/abs/2303.11366). This is episodic, per-task memory rather than a reusable skill library.

**Evolving context, playbook and cheatsheet**
- **Dynamic Cheatsheet** (Suzgun et al., arXiv 2504.07952, Apr 2025) is a self-curated persistent memory of strategies and code snippets used at test time. Claude 3.5 Sonnet's AIME accuracy more than doubled, and GPT-4o on Game of 24 went from 10% to 99% by reusing a found Python solution. GPQA-Diamond +9% and MMLU-Pro +8% for Claude. The memory holds "concise, transferable snippets rather than entire transcript" — [V] [arXiv 2504.07952](https://arxiv.org/abs/2504.07952).
- **ACE, Agentic Context Engineering** (Zhang et al., arXiv 2510.04618, Oct 2025, v3 Mar 2026; ICLR 2026) builds on Dynamic Cheatsheet. It names two failure modes:
  - **brevity bias**: summaries drop domain insights.
  - **context collapse**: full LLM rewrites of the accumulated context gradually erode detail and cause sharp performance drops (observed in AppWorld).
  The fix is Generator, Reflector and Curator roles with **incremental "delta" updates** (localized edits) instead of monolithic rewrites. Results: +8.6% average on finance benchmarks, and it matches the top production agent on the AppWorld leaderboard (beats it on test-challenge) with a smaller open model — [S] [arXiv 2510.04618](https://arxiv.org/abs/2510.04618).
- **RIZZ** (arXiv 2606.20638, 2026) extends ACE with branch-local, family-level and global playbooks instead of one playbook — [S] [arXiv 2606.20638](https://arxiv.org/pdf/2606.20638).

**Prompt optimization as automatic skill refinement**
- **OPRO** (Yang et al., arXiv 2309.03409, Sep 2023): the LLM acts as an optimizer over a scored history of prompts. Prompts beat human-designed ones by up to 8% on GSM8K and up to 50% on BBH — [V] [arXiv 2309.03409](https://arxiv.org/abs/2309.03409).
- **TextGrad** (Yuksekgonul et al., arXiv 2406.07496, Jun 2024) backpropagates natural-language "gradients" through compound systems. GPQA zero-shot for GPT-4o went from 51% to 55%, with a 20% relative gain on LeetCode-Hard — [V] [arXiv 2406.07496](https://arxiv.org/abs/2406.07496).
- **GEPA** (Agrawal et al., arXiv 2507.19457, Jul 2025; DSPy optimizer) samples trajectories, reflects in natural language, proposes and tests prompt updates, and merges lessons from a **Pareto frontier** of candidates. It beats GRPO by 6% on average (up to 20%) with up to 35x fewer rollouts, and beats MIPROv2 by more than 10% — [V] [arXiv 2507.19457](https://arxiv.org/abs/2507.19457).

**Surveys and syntheses (2026)**
- **Dynamic Agent Skills: A Lifecycle Survey** (Yubo Li, CMU, arXiv 2607.10113, Jul 2026) covers 124 papers (2 from 2023, 19 from 2025, 103 from 2026), so the field exploded in 2026. Its 8 lifecycle stages: evidence acquisition → proposal → verification/admission → organization/storage → retrieval/composition → maintenance/repair → distillation/portability → governance/provenance. Its 10 library operators: Add, Refine, Merge, Split, Prune, Distill, Abstract, Compose, Rewrite, Rerank. It warns that "skill generation is not library learning" without verification — [V] [arXiv 2607.10113](https://arxiv.org/html/2607.10113v1).
- Other 2026 surveys and benchmarks seen but not read: SoK: Agentic Skills ([arXiv 2602.20867](https://arxiv.org/pdf/2602.20867)), Agent Skill Evaluation and Evolution ([arXiv 2606.11435](https://arxiv.org/html/2606.11435v1)), "Harnessing Agent Skills" reference architecture ([arXiv 2606.20631](https://arxiv.org/pdf/2606.20631)), SkillNet ([arXiv 2603.04448](https://arxiv.org/pdf/2603.04448)) — [S].

### Inferences
- Code skills (Voyager, ASI, SkillWeaver) can be verified by execution. Prompt-like text skills, which is what StudyKit has, cannot. Their "verification" has to be a user signal or an LLM judge plus a small eval set, so the evidence on unverified skill generation (Section 3) matters most for StudyKit.
- ACE's delta-update finding maps directly onto versioning. An AI-proposed improvement should be a **diff/patch** the user reviews, not a full regeneration of the skill text.
- TroVE and LATM show two different reuse benefits: smaller and simpler libraries, and reuse that amortizes the cost of making a skill.

### Gaps
- I did not open the full papers for Voyager's retrieval top-k details, ExpeL's insight ADD/EDIT/UPVOTE/DOWNVOTE operators (recalled from memory, not verified this session), or AWM's exact induction prompt.
- The DSPy core paper (Khattab et al., arXiv 2310.03714) was not fetched.

---

## 2. Anthropic Agent Skills, OpenAI equivalents, Claude Code skills; how descriptions drive selection

### Takeaway
SKILL.md is now a cross-vendor standard: a folder plus YAML frontmatter (`name`, `description`) plus a Markdown body, loaded through progressive disclosure. Selection runs almost entirely on the `description` text, which is always in context. Claude Code has merged slash commands into skills and added explicit controls over who may invoke a skill (user only vs. model allowed).

### Cited Findings
- **Timeline**:
  - `anthropics/skills` repo created 2025-09-22.
  - Skills launched as an Anthropic feature on **2025-10-16**.
  - Published as an open standard at agentskills.io on **2025-12-18**, with a spec plus the `skills-ref` validator.
  - Governance donated to the Linux Foundation's Agentic AI Foundation (AAIF) on **2026-10-22**.
  - Anthropic's donation post claims more than 70 platforms integrate it, and the official showcase lists 46 clients (Nov 2026) — [S] [agentskills overview via search](https://www.unite.ai/anthropic-opens-agent-skills-standard-continuing-its-pattern-of-building-industry-infrastructure/), [ahood.dev](https://www.ahood.dev/blog/agent-skills-open-standard), [Anthropic news](https://www.anthropic.com/news/skills). The AAIF donation date and the platform counts come from secondary sources; verify against Anthropic's own post.
- **Engineering blog** (2025-10-16) describes three disclosure levels: metadata only ("just enough information for Claude to know when each skill should be triggered"), then the full SKILL.md, then bundled files read on demand. Its advice: "Pay special attention to the `name` and `description`… Claude will use these when deciding whether to trigger the skill". Install only from trusted sources and audit bundled scripts. Iterate by watching real usage. "Ask Claude to capture its successful approaches and common mistakes into reusable context and code" — [V] [Anthropic Engineering](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills).
- **Spec** (agentskills.io/specification):
  - `name` is ≤64 chars, lowercase/digits/hyphens, and must match the directory.
  - `description` is ≤1024 chars and should say "what the skill does and when to use it" with specific keywords. The doc contrasts a good example with "Helps with PDFs."
  - Optional fields: `license`, `compatibility` (≤500), `metadata` (string map; the example uses `author` and `version`), and `allowed-tools` (experimental).
  - Token budget: metadata ~100 tokens per skill at startup, body under 5,000 tokens recommended, SKILL.md under 500 lines, file references one level deep.
  - **The spec has no version field. Versioning goes in `metadata`** — [V] [agentskills.io/specification](https://agentskills.io/specification).
- **Claude Code** (docs, fetched Dec 2026):
  - Custom commands are merged into skills, so `/name` invokes a skill.
  - `disable-model-invocation: true` means the user must invoke it. `user-invocable: false` makes it model-only background knowledge.
  - `when_to_use` adds trigger context. Description plus `when_to_use` are truncated at **1,536 chars** in the listing.
  - Scopes and precedence: Enterprise > Personal > Project. Plugin skills are namespaced as `/plugin:skill`.
  - Up to 5 most recent skill invocations (25k-token budget) survive auto-compaction.
  - Troubleshooting "Claude ignores skill": rewrite description/`when_to_use`.
  — [V] [Claude Code skills docs](https://code.claude.com/docs/en/skills).
- **OpenAI**:
  - Skills support appeared quietly in Codex CLI and ChatGPT around 2025-12-12 ([Simon Willison](https://simonwillison.net/2025/Dec/12/openai-skills/)).
  - Codex officially announced it on 2025-12-19. Skills are invoked with `$skill-name` or chosen automatically from the prompt, and Codex ships system skills (plan, skill-creator, skill-installer) ([OpenAI Devs on X](https://x.com/OpenAIDevs/status/2002099762536010235)).
  - 2026: ChatGPT Business/Enterprise/Edu Skills tab invoked with `@`. Codex reads `.agents/skills` — [S] [nwai.co guide](https://nwai.co/skills/guides/chatgpt-skills). Plan availability comes from third-party guides.
- Cursor added SKILL.md support in v2.4 (2026-01-22) — [S] [ahood.dev](https://www.ahood.dev/blog/agent-skills-open-standard).
- A study of 138K public SKILL.md files reportedly found "widespread packaging and routing defects" — [S] (citation not identified, from a search summary).

### Inferences
- StudyKit "/" skills map cleanly to `disable-model-invocation: true` (user-invoked) semantics. If the AI is ever allowed to auto-suggest a skill, the description becomes the routing key and needs the "what + when" discipline.
- Adopting SKILL.md-compatible fields (`name`, `description`, `metadata.version`/`author`) would make import and export with Claude, Codex and Cursor cheap.
- Provenance and versioning are left to clients, so StudyKit must design them itself (Section 4).

### Gaps
- I did not read Anthropic's own AAIF donation post or OpenAI's official skills docs page directly.
- No public data was found on real-world auto-trigger precision or recall for Anthropic or OpenAI skills.

---

## 3. Detecting skill candidates, evaluating versions, dedup/merge/deprecation, library growth vs. quality

### Takeaway
2026 evidence agrees on three points:
- **Self-generated, unverified skills do not help on average.** Human-curated skills help a lot.
- **Repeated LLM rewriting without feedback degrades skills** toward the model's prior.
- **Larger libraries hurt selection**, mainly through "skill shadowing" by similar skills rather than context length.

Together these support StudyKit's choice: the AI proposes, the human adopts, and changes are evaluated against real signals.

### Cited Findings
**Self-generated vs. curated**
- **SkillsBench** (arXiv 2602.12670, Feb 2026): 86 tasks from 105 experts.
  - v1 (7 setups): curated skills give **+16.2pp** (40.6% vs. 24.3% with no skills), while self-generated skills give **−1.3pp** (21.0%).
  - Self-written skills are "vague or incomplete", e.g. "use pandas" with no specific API patterns.
  - Focused, moderate-length skills gave +18.8pp, while "comprehensive" exhaustive skills gave −2.9pp.
  - 16 of 84 tasks got worse with skills, by up to −39.3pp on tasks the model already did well, because of conflicting guidance.
  - Haiku 4.5 with curated skills (27.7%) beat Opus 4.5 without skills (22.0%).
  - v1.1 (18 setups): curated skills raise the pass rate from 33.9% to 50.5%, and self-generated skills fall 1.3pp below baseline.
  — [S] [arXiv 2602.12670](https://arxiv.org/html/2602.12670v3), [HF page](https://huggingface.co/papers/2602.12670).
- Contradicting result: **Skill∞** (arXiv 2610.35434) reports that recursive self-revision with execution feedback reaches 60.7% on SkillsBench, above human-curated skills (56.4%) — [S] [arXiv 2610.35434](https://arxiv.org/pdf/2610.35434). The difference is feedback, so this does not contradict the next finding.
- **"How Feedback-Free Self-Evolution Reshapes Agent Skills"** (Guo et al., arXiv 2611.25534, 2026-11-19): repeatedly rewriting expert skills *without feedback* makes "every model… worse… by 15 points on average on SkillsBench after thirty rounds". Rewriting "pulls skills toward [the model's] prior and gives up first the knowledge outside it". **SkillDiff** marks the expert-only knowledge in place and raises pass rate by 4.8 points without changing the text — [V] [arXiv 2611.25534](https://arxiv.org/abs/2611.25534).

**Library size**
- **"More Skills, Worse Agents? Skill Shadowing"** (Song & Wei, Databricks, arXiv 2605.24050, May 2026):
  - Growing from a small helpful set to 202 skills cuts performance by up to 21%.
  - About 68% of the degradation is "skill shadowing", where a similar distractor gets picked. The context-overhead effect is statistically insignificant.
  - Setup: 52/102/202-skill libraries, Haiku 4.5 and Sonnet 4.6, 2,545 trajectories.
  - Mitigations: retrieval pre-filtering, **description disambiguation**, learned routing.
  — [V] [arXiv 2605.24050](https://arxiv.org/html/2605.24050v1).
- A size sweep summarized in the lifecycle survey ("Single-Agent-Skills", Li 2026) finds selection holds at about 96–98% up to 16–32 skills, then falls to 92% at 64, 78% at 128 and 64% at 256 without hierarchical routing — [V, as reported in survey] [arXiv 2607.10113](https://arxiv.org/html/2607.10113v1).
- "Scaling Laws of Skills": routing accuracy decays logarithmically with library size (R²>0.97), ending in capture by over-general "black-hole skills" — [S] [ResearchGate](https://www.researchgate.net/publication/404990854_The_Scaling_Laws_of_Skills_in_LLM_Agent_Systems).
- SkillZip: going from 200 to 100K skills drops Ret@1 from 72.1 to 41.8, and the similar-skill confusion rate rises from 8.5% to 48.2% — [S] [arXiv 2608.05604](https://arxiv.org/pdf/2608.05604).
- SkillRet benchmark: about 16K skills, and off-the-shelf retrievers struggle — [S] [arXiv 2605.05726](https://arxiv.org/abs/2605.05726v1).

**Maintenance**
- TroVE's periodic trimming gives 79–98% smaller toolboxes with higher accuracy ([V] above). The lifecycle survey calls maintenance "load-bearing" at moderate-to-large sizes and lists Prune/Merge/Rerank operators (AutoRefine, SkillOps, Wild-Skills) — [V] [arXiv 2607.10113](https://arxiv.org/html/2607.10113v1).
- **SkillOps** (arXiv 2605.13716) treats the library as software with technical debt (retire/merge/repair cycles) and stays stable from 200 to 2,000 skills — [S] [arXiv 2605.13716](https://arxiv.org/html/2605.13716v1).

**Detecting candidates from repetition**
- **Mining Agent Skills from Production Traces** (arXiv 2610.05777): a separate skill-mining agent reviews execution traces of recurring enterprise requests (returns, access requests) and curates reusable instructions — [S] [arXiv 2610.05777](https://arxiv.org/pdf/2610.05777).
- **"Skills Should Form Habits"** (Weber & Taneja, arXiv 2609.25299, Sep 2026): mined candidate skills *compete against the incumbent* rather than replacing it, which is essentially A/B with a champion/challenger. It reports that 95.3–97.2% of agent generation goes to re-deriving known plans — [S] [arXiv 2609.25299](https://arxiv.org/abs/2609.25299).
- **Personalized skills for coding agents** (arXiv 2608.10319): mines developer preferences from 206 real sessions. "Repeated pushback" (user corrections) is a signal, and evaluation replays sessions against a simulated developer. It cites AutoSkill (recurring preferences from dialogue becoming skills) and work turning user corrections into persistent rules — [S] [arXiv 2608.10319](https://arxiv.org/abs/2608.10319v1).
- Trajectory mining for SKILL.md: frequent action subsequences across many users mark natural skill units — [S] [arXiv 2606.20363](https://arxiv.org/html/2606.20363).
- LATM's "functional cache" is an early version of the same idea: recurring request classes get a cached tool — [V] [arXiv 2305.17126](https://arxiv.org/abs/2305.17126).

### Inferences
- **Proposal trigger for StudyKit:** good candidates are semantically similar user requests that recur (e.g. ≥3 times across ≥2 sessions with similar instructions) or the same corrections repeated. The proposal should be built from the user's *own* instructions and edits, because the expert or user knowledge is the value; generic model text is not (SkillsBench, SkillDiff).
- **Version evaluation:** no paper found measures "user edits after output" or acceptance rate for prompt-skills specifically. The closest analogues are champion/challenger (2609.25299), replay against recorded sessions (2608.10319), and GEPA-style Pareto comparison. Practical signals to use: invocation count, re-invocation within a session (dissatisfaction), edit distance between AI output and what the user keeps, explicit thumbs, and rollback events.
- **Dedup and growth:** before saving a new skill, check its embedding and description similarity against existing ones and suggest merging. Prompt for disambiguating descriptions. Mark unused skills stale after N days rather than deleting them. Personal libraries likely stay under 30–60 skills, where flat selection still works (inference from the size sweep). Because StudyKit skills are invoked explicitly with "/", shadowing mostly affects the autocomplete UX, not model routing.
- **Never auto-rewrite:** the feedback-free study is direct evidence for "AI proposes, never silently adopts". It also argues against periodic "tidy up my skills" rewrites unless they are diffs the user approves.

### Gaps
- I found no published A/B framework with user-edit-distance metrics for prompt-type skills.
- No empirical deprecation policy (TTL, usage thresholds) with evidence was found.
- The SkillsBench numbers come from search summaries (paper versions differ).

---

## 4. Human-in-the-loop curation, sharing, versioning (forks, provenance)

### Takeaway
Research treats governance and provenance as an under-developed lifecycle stage. Industry practice (Claude Code scopes, plugins, AAIF standard) provides scope layering and namespacing but no built-in version or fork semantics. Human curation is the main quality lever the evidence supports.

### Cited Findings
- The lifecycle survey lists "Governance & Provenance (lineage, attribution, rollback)" as a stage. It notes that in community and human-in-the-loop systems (SkillClaw, AutoSkill, AgentSkillOS) "library quality is bounded by the weakest authors" without active curation. It also says benchmarks "under-report library trajectories, usage–utility gaps, and safety surfaces" — [V] [arXiv 2607.10113](https://arxiv.org/html/2607.10113v1).
- Claude Code layers scopes (Enterprise > Personal > Project) and namespaces plugin skills, so a shared skill with the same name does not overwrite a personal one; both load. Synced skills are read-only locally — [V] [Claude Code docs](https://code.claude.com/docs/en/skills).
- The spec puts `author`/`version` in free-form `metadata`. There is no lineage field — [V] [agentskills.io](https://agentskills.io/specification).
- Anthropic's security guidance: install skills only from trusted sources and audit bundled scripts and network instructions — [V] [Anthropic Engineering](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills).
- SkillWeaver shows that skills transfer across agents, from strong to weak (+54.3%). This supports sharing as a value multiplier — [S] [arXiv 2504.07079](https://arxiv.org/abs/2504.07079).
- LYRA (robotics, IEEE RA-L 2026) distills human feedback into modular, reusable skills — [S] [arXiv 2509.18597](https://arxiv.org/pdf/2509.18597).

### Inferences
- For StudyKit:
  - Keep immutable versions (v1, v2…) with a `parent_version` pointer. A fork records `forked_from` (skill id plus version) and the original author.
  - A class or project share should be a **pinned version**, so the owner's later edits don't silently change a classmate's skill. Offer "update available" instead.
  - Name clashes are resolved by namespacing (personal vs. class), as in Claude Code.
  - AI proposals are stored as pending drafts or diffs and shown with their evidence (which repeated requests triggered them).
- Since "quality is bounded by the weakest authors", shared libraries at class level benefit from lightweight curation by the teacher or owner and from usage counts. This should stay consistent with StudyKit being a free tool rather than a tutor.

### Gaps
- No academic study of fork/merge semantics for prompt-skills in multi-user education settings was found.
- No data on skill-marketplace quality, beyond the unverified 138K-SKILL.md defect claim.

---

## 5. Cognitive-science parallels (ACT-R proceduralization, Fitts & Posner, Soar chunking)

### Takeaway
Classic skill-acquisition theory describes the same pipeline the agent literature rediscovered:
- slow, interpreted use of declarative instructions;
- compilation into a direct procedure through practice;
- automatic execution.

These theories also include generalization, discrimination and strengthening. Those map onto skill merging, splitting, and usage-based ranking.

### Cited Findings
- **Anderson (1982), "Acquisition of cognitive skill"** (*Psychological Review* 89(4)) has two stages: a declarative stage, where facts are interpreted by general procedures, and a procedural stage. **Knowledge compilation** is composition (collapsing production sequences into one) plus **proceduralization** (embedding facts into productions) — [S] [ResearchGate](https://www.researchgate.net/publication/232496982_Acquisition_of_cognitive_skill), [EduTech Wiki](https://edutechwiki.unige.ch/en/Adaptive_control_of_thought_theory).
- ACT-R also has learning by **generalization** (broader productions), **discrimination** (narrower productions) and **strengthening** (frequently used productions win) — [S] [EduTech Wiki](https://edutechwiki.unige.ch/en/Adaptive_control_of_thought_theory).
- **Production compilation** (Taatgen & Anderson 2002) merges two rules that fire in sequence into one. After compilation the model no longer needs to retrieve the declarative chunks — [S] [Taatgen, Lebiere & Anderson, "Modeling paradigms in ACT-R"](https://www.ai.rug.nl/~niels/publications/taatgenLebiereAnderson.pdf).
- **Fitts & Posner (1967)**, *Human Performance* (Brooks/Cole), describe cognitive, associative and autonomous stages as a continuum from effortful to automatic. Anderson's declarative / compilation / procedural stages map onto them — [S] [Springer Motor Learning entry](https://link.springer.com/rwe/10.1007/978-1-4419-1428-6_869), [ResearchGate](https://www.researchgate.net/publication/330348255_Reflections_on_athletes'_mindfulness_skills_development_Fitts_and_Posner's_1967_three_stages_of_learning).
- **Soar chunking** (Laird, Rosenbloom & Newell, *Machine Learning* 1(1):11–46, 1986, doi:10.1023/A:1022639103969) "acquires rules from goal-based experience". It learns macro-operators by caching the results of subgoal problem solving, began as a model of practice, and accounts for power-law learning curves — [S] [Springer](https://link.springer.com/content/pdf/10.1023/A:1022639103969.pdf), [ACM DL](https://dl.acm.org/doi/abs/10.1023/A:1022639103969).

### Inferences
Mapping to agents and StudyKit:
- **Declarative stage**: the user explains a procedure in chat each time.
- **Compilation**: a repeated pattern is proposed as a "/" skill. This mirrors Soar chunking (caching subgoal results) and LATM's cache.
- **Strengthening**: usage-based ordering in autocomplete.
- **Generalization/discrimination**: merging near-duplicates, or splitting an over-general skill. The over-general case is the "black-hole skill" problem.

The theories also predict *Einstellung*-style over-reliance on compiled procedures. That supports keeping skills inspectable and editable rather than opaque.

### Gaps
- I did not open Anderson 1982 or Laird et al. 1986 full texts. Details come from secondary summaries.
- No 2025–26 empirical work explicitly testing ACT-R-style compilation in LLM agents was verified. One preprint, "Metacognitive Skill Learning: A Computational Account" (arXiv 2608.12393), appeared in results but was not read.
