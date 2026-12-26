# BFF-Pet

*Celeste*-inspired pixel-art whale-maid desktop pet built on a lightweight microkernel architecture. Supports both standalone transparent desktop mode and embedding into third-party clients, with optional on-demand plugins.

## Roadmap

1. **Phase 1 (`packages/text-engine/`, Current Priority)**: Borderless transparent overhead dynamic text engine, inline style codes, 4-layer anti-background legibility pipeline, and Minecraft-torch-style pixel smoke dissipation.
2. **Phase 2 (`packages/pet-renderer/`)**: Full Option-D pixel-art animation set and 6–8 frame alternating gait cycles.
3. **Phase 3 (`hosts/` & `plugins/`)**: Dynamic cursor/window tracking, height adaptation, screen boundary collision, Privacy Shield (`cover_eyes`), and dual-host integration.

## Repository Structure

* `AGENTS.md` — L0 AI entry index & document routing table
* `docs/specs/` — L1 authoritative specifications (architecture, text engine, dev rules, code style, data layout, frozen registry)
* `docs/tasks/` — L2 atomic task briefs, backlog, and temporary patch ledger
* `docs/research/` — L3 open-source research notes (with license verification)
* `assets/` — Read-only lossless pixel-art sprites and visual previews
* `tests/smoke/` — Automated repository rule & leak-prevention gates
* `legacy/` — Archived v1 Tkinter prototype

## Quality Gate

Run the zero-dependency repository rules & leak-prevention gate (Node.js >= 20):

```bash
node tests/smoke/check_repo_rules.mjs
```
