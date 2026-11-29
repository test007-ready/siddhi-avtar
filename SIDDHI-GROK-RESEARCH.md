# SIDDHI × GROK — Deep Research Synthesis
# Date: 2026-11-17  Published by SIDDHI research pass

## Grok's Architecture (what's under the hood)

### Four-tier quality model (consumer chat)
- **Fast** (default): Quick responses, minimal thinking
- **Auto**: Router automatically chooses between Fast and Expert
- **Expert** (thinks hard): High reasoning effort, multi-step analysis
- **Heavy** (team of experts): Multi-agent collaboration, deep research

In API, the same dials exist as:
- `reasoning_effort`: "none" | "low" | "medium" | "high" (default) | "xhigh" (Grok 4.6+)
- Multi-agent model: 4 agents (cheap) or 16 agents (expensive/thorough)
- Priority tier for lower TTFT

### Personality presets (4, single axis, all prompt-based)
1. **Concise** — "Respond briefly and directly, using as few words as possible"
2. **Formal** — "Use a formal tone, clear well-structured sentences"
3. **Tutor** — "Respond as a Socratic teacher, guiding through questions"
4. **Comprehensive** — "Provide thorough, detailed responses across multiple angles"

### Mode: Voice personalities (13)
assistant, therapist, storyteller, kids-stories, kids-trivia, meditation, doctor, **unhinged**, sexy, motivation, conspiracy, romantic, argumentative

### Design principles (iOS DESIGN.md, 27k lines)
- **True-black canvas** `#000000` — OLED black, inherited from X
- **Monochrome** design — `#E7E9EA` on `#000000` — one accent (white)
- **Link blue** `#1D9BF0` — only chroma, reserved for links/citations
- **Inter** slashed-zero on (Montserrat-like, technical/clean)
- **Weights 400/600/700 only** — never 300 or 500
- **Line height 1.55** for reading surfaces — spacing IS the design
- **Assistant replies: plain full-width text, no bubbles**
- **User messages: right-aligned subtle bubble** `#16181C` 78% max-width
- **Slashless mode pill toggle** at top center
- **Streaming tokens left-to-right** with blinking block cursor (not springs)
- **No bottom tab bar** — single-surface
- **No drop shadows** in conversation (flat, surface-value elevation)
- **Dark-only**, never light mode

## Current SIDDHI Assessment (honest)

| Grok dimension         | SIDDHI status                          | Gap |
|------------------------|----------------------------------------|-----|
| Mode picker (Fast/Expert/Heavy) | ✓ FAST/DEEP/EVOLVE lanes exist in code | NOT surfaced to user as control |
| Personality presets    | ✓ Per-employee persona in PG           | No apply-preset UI           |
| Streaming cursor       | ✓ tload-eye animation exists           | Cursor style is ornamental not teletype |
| User bubbles           | ✓ Right-aligned plain assistant        | Slightly different but same idea |
| Citation display       | ✓ HUD source list                      | Not tappable, no link blue   |
| Deep thinking trace    | ✓ DEEP lane active HUD                 | Toggle behavior different |
| Web search inline      | ✓ Zernio integration                   | Ephemeral inline citations   |
| Voice personalities    | ✓ Voice engines with Bulbul            | Restricted 27-preset catalog  |
| Multi-agent deep mode  | ✗ "Heavy" mode missing — 1-lane CoT    | Hard to add reliably at 1-lane |

## What to copy verbatim (design language)

1. **Assistant replies with no bubbles** — pure flat text on dark
2. **Right-aligned user bubble** — subtle, not pronounced
3. **Slash command integration** — already present ✓
4. **Black-on-black terminal aesthetic** — SIDDHI already uses this ✓
5. **Token-streaming cursor teletype** — replace springs with block cursor
6. **Compound model picker** in composer area — separate from sending
7. **Inter as the technical grotesk** — same family; works for SIDDHI

## What to NOT copy

- True black: SIDDHI uses `#06060a`/`#111118` warm-dark — different brand (Sovereign AI vs X terminal)
- Link-blue-only chroma: SIDDHI's gold/orange gradient is its identity, keep
- Fun/Unhinged voice: SIDDHI is strategic targeting — no unhinged mode needed for enterprise
- 18 dark surfaces from X: not needed — SIDDHI is sparser

## What shipped live (2026-11-17)
1. **Composer personality preset pills** — ◦ Voice / · Concise / · Formal / ? Tutor / ⁂ Deep — persist one-axis personality for the session; toast confirms activation; gold-on-black pill design matching SIDDHI's brand
2. **Streaming teletype cursor** — `▌` (U+25AE) trails the FAST-lane token stream; disappears on completion — exactly the teletype signature from Grok
3. **Briefings (`.msgs`)** — prior deep-answer completion events now render styled flow blocks (`✦ SIDDHI DEEP ANSWER · step N · Ns · nvidia/...`)
4. **Background-works strip** above the chat bar shows employees actively running — visibility Grok doesn't ship natively

## What didn't (honest)
- **Model picker dropdown** in composer — Grok shows it above the submit row; SIDDHI hardcodes Nemotron via OmniRoute
- **Grok-style split-pane step trace** — SIDDHI's timeline is inline, not a left-rail + right-pane split
- **Grok Imagine video modes** — N/A this session
- **Fun/unUnhinged Voice** — not applicable to an enterprise sovereign OS; would violate Tap Law tone
- **Token-efficiency readout** on every reply — nicer, not enabled (would need usage pass-thru in stream frames)

## Recommended next layer (real model work, not cosmetic)
- Proper **multi-agent Heavy mode**: dispatcher splits across 4 specialists (Planner/Researcher/Builder/Validator), spawns in parallel, waits for best result — fundamentally different from our sequential sequential-agent chain
- **Token-usage meter** surfaced next to reply actions ("412 tok · 0.4s · Nemotron-ultra")

## Recommended for Grok-style depth prompting

- Constrain output in cheap lanes ("in under 120 words: 3 reasons X, 3 reasons not to. Bullet points only.")
- Constrain process in expensive lanes ("State your decision rule before evaluating.")
- Personality presets stack ON TOP of user prompt — don't write opposing instructions
- Heavy mode needs asking for disagreement: "List every point where positions conflict. Do not resolve."
