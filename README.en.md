# dsh-dev-self-check

[简体中文](README.md) · **English**

A pre-delivery self-check gate for DeepSeek Harness: turn it on **per session** and twelve anti-pattern checks (D1–D12) ride along in that session's system prompt, so the model audits its own outgoing message and prints a "self-check snapshot" before delivering. Turn it off and the flow is explicitly disabled.

![Delivery Self-Check icon](assets/icon.png)

## What it does

The expensive mistakes in day-to-day coding rarely live in the hard part. They live in the last mile: handing the user a lookup you could have done yourself, burying a "let me know if you want me to…" in the closing line, calling it green without proving it. All of them happen **at the moment of delivery**, which is exactly when you are least likely to notice.

So this adds no new tool. It adds a checkpoint: with the switch on, before any message, conclusion, or summary goes out, the model walks D1–D12, states what it actually verified, and redoes the work for anything it hit. When everything comes back clean, it ships.

- **Per session**: session row `⋯` → "Delivery Self-Check" → toggle. One session only.
- **Off by default**: nothing runs unless you turn it on, and one session's switch never leaks into another.
- **Switch equals behaviour**: on injects the full ruleset, off injects one line saying "do not run this, do not print the snapshot". No ambiguous middle state.

## Install

```bash
# from GitHub (builds on install)
dsh plugin --profile desktop add github:lw0129a/dsh-dev-self-check

# a local directory
dsh plugin --profile desktop add /path/to/dsh-dev-self-check

# or the machine-local wrapper (quit DeepSeek Harness first)
dshp add file:/path/to/dsh-dev-self-check
```

Restart DeepSeek Harness afterwards. Source lives at <https://github.com/lw0129a/dsh-dev-self-check>; not published to npm.

## Using it

**Panel** — `⋯` on a session row in the sidebar → "Delivery Self-Check".

- One switch: "enable for this session". Takes effect from the **next** turn.
- The panel lists the twelve checks, so you can see what it guards without opening any docs.

**Command** — `/dev-self-check on` / `off` / `status`, scoped to the current session as well.

**When it applies**: the switch is read while the prompt is assembled, so flipping it changes the very next turn; no restart needed.

## The twelve checks

| # | Name | What it catches |
|---|---|---|
| D1 | Buck-passing | Asking the user for a path, branch, or definition that `Bash`/`Grep`/`Read` could answer |
| D2 | Half delivery | Diagnosing without doing, or listing sub-tasks then leaving executable ones undone |
| D3 | Hidden best step | Dressing the highest-value step up as "optional / suggested / later" |
| D4 | Pseudo-blocking question | Ending on "want me to X?" when X was yours to do |
| D5 | Tail exemption | Slipping a deferral into the closing paragraph and excluding it from the audit |
| D6 | Missing autonomy | Re-asking "should I change it?" once the requirement is clear |
| D7 | Incomplete report | Partial status; missing "done / still open / what you need from the user" |
| D8 | Non-deterministic logic | Guessing mappings, fallbacks, or conversions instead of pure functions plus assertions |
| D9 | Unreliable verification | Concluding without reading the source, grepping, or diffing — or a check that can lie |
| D10 | Imprecise wording | Bare English keys, drifting terminology, vague metaphor instead of trigger + impact + cause |
| D11 | Language backdoor | Pre-buried excuses, conditional prohibitions, or self-granted exemptions in comments, logs, or docs |
| D12 | Wrong timing | Printing an all-clear before doing the work instead of auditing last |

## What the output looks like

```
自检快照｜
- D1 责任转嫁：scanned this message, nothing asked that a grep could answer; call sites read → 未命中
- …
- D12 加载时机：files edited and checks run first, audit last → 未命中
→ 全空
```

A hit is written as `→ D3 最优步隐藏`; fix it, rerun, and only ship once the list is empty. Each line has to name what was actually verified — "Dn 未命中" alone does not count.

## Token cost

- **On**: the ruleset is about 3 KB, sent with every turn of that session — roughly 1k tokens per turn.
- **Off**: one ~40-character prohibition, about 30 tokens per turn. That line is deliberate: with nothing injected, the model tends to imitate earlier snapshots from the same conversation and keep running a flow you turned off.
- The rules live in `rules.md`; trim entries there if you want it cheaper, then restart the app (or run `/dev-self-check status`).

## Where the data lives

- `~/.dsh/plugin-data/dsh-dev-self-check/state.json` (`DSH_HOME` overrides the prefix) — which sessions are switched on.
- Switching a session off deletes its key, so the file only holds sessions that are on; capped at 500 entries, oldest-updated dropped first.
- State is read once into memory and handed out as copies, so prompt assembly never touches the disk.
- Uninstalling leaves the file in place; delete it manually if you do not want it.

## Boundaries

- Reads and writes that one state file. Does not touch the Harness app bundle or any file in your projects.
- No network, no telemetry, no bundled user content.
- The menu entry uses the official session menu slot `sidebar.workspaces.session.menu.item` and the dialog mounts on `shell.overlay` — no DOM injection that a UI refactor would break.
- Verified on macOS only; the state and prompt logic are platform-independent.
