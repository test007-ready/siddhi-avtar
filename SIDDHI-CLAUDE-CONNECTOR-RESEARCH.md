# How Claude binds connectors (MCP servers) to its models — and the exact SIDDHI/Paperclip translation

**Status:** authoritative research pass, 18 Nov 2026. Sources at the bottom.
**Purpose:** every rule here is a contract our `siddhi-mcp` bridge must satisfy so that Paperclip agents (and any Claude client) can actually *see* and *use* all 113 SIDDHI endpoints.

---

## 0. The one-sentence answer

**The model never speaks to the endpoint.** A *client* (Claude app, Claude Code, Paperclip's runtime) holds the MCP connection, converts `tools/list` into model tool-schemas, lets the model emit a `tool_use`, executes `tools/call` over JSON-RPC itself, and feeds the result back as a `tool_result`. So "wiring endpoints to a model" is really **publishing a correct tool catalog + a correct JSON-RPC transport** — nothing else. Get either wrong and the model sees nothing, no matter how good the model is.

```
        ┌──────────────┐   tools/list (JSON-RPC)   ┌────────────────┐
        │  MCP client  │ ────────────────────────▶ │  MCP server    │
        │ (Claude app, │ ◀──────────────────────── │ (siddhi-mcp)   │
        │  Claude Code,│   tool definitions        └───────┬────────┘
        │  Paperclip)  │                                   │
        └──────┬───────┘                                   │ tools/call
               │ converts to model tool schemas            ▼
               ▼                                    ┌────────────────┐
        ┌──────────────┐   tool_use (name+args)     │ SIDDHI API     │
        │    MODEL     │ ────────────────────────▶  │ :3012 /api/*   │
        │ (no network) │ ◀────────────────────────  └────────────────┘
        └──────────────┘   tool_result
```

---

## 1. The four objects in the chain

| Object | Who owns it | What it is |
|---|---|---|
| **Server** | us (`siddhi-mcp`) | One HTTP endpoint, `POST` + `GET`, JSON-RPC 2.0 |
| **Tool** | us | `{name, title, description, inputSchema, outputSchema?, annotations?}` |
| **Client** | Claude / Paperclip runtime | Connects, lists, executes, enforces approvals |
| **Model** | OmniRoute → the actual LLM | Only ever sees tool *definitions*, never a URL |

Consequence that decides our whole design: **the model has no idea an endpoint is a REST route.** It only knows the tool *name* and *description*. Selection accuracy is therefore a **copywriting problem** as much as an engineering one (§6).

---

## 2. Contract A — the transport handshake (get one byte wrong, no connection)

MCP Streamable HTTP. Exact requirements from the spec:

| # | Rule |
|---|---|
| A1 | **One endpoint path** must accept both `POST` and `GET` (ours: `/mcp`) |
| A2 | Client sends `Accept: application/json, text/event-stream` and we **must** handle either reply type |
| A3 | A `POST` body is **exactly one** JSON-RPC message (request, notification, or response) |
| A4 | If the body is a **notification or response** → answer `202 Accepted` with **no body** |
| A5 | If it's a **request** → answer `application/json` (one object) **or** `text/event-stream` |
| A6 | `initialize` may return `Mcp-Session-Id`; if we do, the client **must** echo it on every later request. Unknown/expired session → `404`, client re-initializes |
| A7 | Client sends `MCP-Protocol-Version: 2025-06-18` on all post-initialize requests. **Missing header → server must assume `2025-03-26`. Invalid value → `400`** |
| A8 | Version negotiation: we echo the client's version if we support it, otherwise return *our* latest and let the client decide |
| A9 | `GET` without a server-push stream may legally return **`405`**; a stream must be `text/event-stream` |
| A10 | `DELETE` terminates the session; may return `405` if we don't support it |
| A11 | Security: **validate `Origin`**, bind localhost when local, authenticate every connection |

The lifecycle is strict: `initialize` → `notifications/initialized` → normal traffic. A server must not send requests before `initialized` arrives.

**Why this matters for us:** the bridge currently answers correctly for the happy path but ignores `MCP-Protocol-Version` and issues a session ID on every response instead of at initialization. Both are tolerated by lenient clients and rejected by strict ones. Fixing them costs ~20 lines.

---

## 3. Contract B — the tool schema

`tools/list` returns `{tools:[...], nextCursor?}` (pagination supported). Per tool:

```json
{
  "name": "siddhi_employees",
  "title": "List employees",
  "description": "List employees — SIDDHI staff roster (names, roles, lanes, skills). Read-only. GET /api/employees.",
  "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false },
  "outputSchema": { "type": "object" },
  "annotations": {
    "readOnlyHint": true,
    "destructiveHint": false,
    "idempotentHint": true,
    "openWorldHint": false
  },
  "_meta": { "anthropic/alwaysLoad": true }
}
```

Rules that actually change behaviour:

- **`annotations` are advisory only.** The spec says clients *MUST treat them as untrusted unless the server is trusted*. Paperclip does exactly that: *"A provider annotation is authoritative. If the server marks a tool `destructiveHint`, it is destructive regardless of its name."* So annotations can **raise** risk in Paperclip but never lower it below what the name implies. Never annotate a send as `readOnlyHint: true` — it will be believed, and it will also be wrong.
- **`destructiveHint` is sticky.** Once true, Paperclip classifies destructive no matter the name.
- **Name-based inference is the fallback.** Verbs `delete/remove/destroy/unpublish` → destructive; `create/update/write/send/publish/post/archive` → write. Our route names must not accidentally under-classify.
- **`title`** is the human label in the Paperclip permission UI — with 113 actions, this is what makes the list reviewable.
- **`outputSchema` + `structuredContent`** let a client validate results instead of guessing (§4).
- **`_meta["anthropic/alwaysLoad"]`** — Claude Code honours it per tool; `_meta.ui.visibility: "model"` marks a tool as model-visible rather than UI-only.
- **Name length:** Claude Code forms `mcp__<server>__<tool>` and a full name over **128 chars** makes the tool unavailable. Our longest is ~40. Fine — but never let it grow.

---

## 4. Contract C — results, errors, limits

Two different failure channels — using the wrong one makes an agent retry forever or silently swallow a failure:

| Situation | Channel |
|---|---|
| Unknown tool, malformed args | **JSON-RPC error** (`-32602`) |
| API returned 4xx/5xx, business failure | **result with `isError: true`** + text explaining |

Result shape: `content: [{type:"text", text:"..."}]`, optional `structuredContent` (with the JSON also serialised into a text block for backwards compatibility), plus `isError`.

**Hard limits we must respect (these are the numbers that break agents):**

| Limit | claude.ai / Desktop | Claude Code |
|---|---|---|
| Max tool result | ~**150,000 chars** | **25,000 tokens** (`MAX_MCP_OUTPUT_TOKENS`) |
| Tool call timeout | **240 s** | `MCP_TOOL_TIMEOUT` |
| Idle timeout (HTTP) | — | **5 min** |

Our API already has slow paths (agent runs, eyes/steel). So the bridge must: truncate at ~100k chars with an explicit `truncated: true` marker, default a 120 s timeout, and **never** let a slow run block the MCP call past 240 s — return a handle instead.

---

## 5. Contract D — auth, and the four governance gates

Claude supports three auth shapes; Paperclip supports exactly the same three:

| Shape | Claude | Paperclip |
|---|---|---|
| OAuth 2.1 (+ DCR, callback `https://claude.ai/api/mcp/auth_callback`) | yes | yes ("Paperclip registers a client") |
| **Static key in a header** | `authorization_token` | *"It wants a key… Paperclip sends your key as an Authorization header"* |
| None ("open to anyone with the address") | yes | yes — *"treat that address as the credential"* |

Both products then apply the **same four gates**, in the same order:

1. **Connection** (does a credential exist)
2. **Identity** (whose account)
3. **Agent access** (may this agent use it at all)
4. **Per-action permission** — `Allowed` / `Ask first` / `Off`

And both map onto the Messages API's declarative form, which is the clearest statement of the model:

```json
"mcp_servers": [{ "type": "url", "url": "...", "name": "siddhi", "authorization_token": "..." }],
"tools": [{
  "type": "mcp_toolset",
  "mcp_server_name": "siddhi",
  "default_config": { "enabled": true, "defer_loading": true },
  "configs": { "siddhi_health": { "enabled": true, "defer_loading": false } }
}]
```

`enabled` = gate 4. `defer_loading` = gate 6 (context). Everything else is plumbing.

**Implication for SIDDHI:** a static bearer key is the right choice (no OAuth server to build, matches Paperclip's key flow, revocable by rotating one env var). The Owner still holds the only credential.

---

## 6. Contract E — the scaling law (the finding that changes our design)

This is the single most important number in the whole research pass, and it comes from Anthropic's own docs:

> **"Claude's ability to pick the right tool degrades once you exceed 30–50 available tools."**

And:

> A typical multi-server setup can consume **~55k tokens in definitions before Claude does any work.**

We have **113 routes**. Exposing 113 flat tools is therefore **3× past the accuracy cliff** — an agent would see a wall of near-identical names (`siddhi_employees`, `siddhi_employees_save`, `siddhi_assignments`, `siddhi_assignments_add`…) and pick wrong. This is not a hypothetical; it is the documented failure mode.

**The fix — tool search — and both of its variants:**

| Variant | Query style | Limit |
|---|---|---|
| `tool_search_tool_regex_20251119` | Python `re.search` pattern, case-insensitive | 200 chars |
| `tool_search_tool_bm25_20251119` | natural language | 500 chars |

Mechanics: tools get `defer_loading: true`; at least one tool stays non-deferred; the model searches; results come back as `tool_reference` blocks (≤5 by default, model may ask for up to 10,000); the API expands them inline; the model then calls the discovered tool. **Max 10,000 deferred tools per request.**

Claude Code applies the same idea by default: only tool *names* + server instructions load at session start, `ENABLE_TOOL_SEARCH=auto` turns it on once definitions exceed **10% of the context window**, and per-server `alwaysLoad` / per-tool `_meta["anthropic/alwaysLoad"]` opt out.

Selection-quality levers, verbatim from the docs:
- Keep the **3–5 most-used tools non-deferred**.
- **Namespace by resource** so one search matches a whole group.
- Put the words the model will search for **near the start** of the description — *"tool search reads only the part within the shorter limit."*
- Argument **names and descriptions are searched too**.
- Descriptions are the accuracy budget; vague names lose.

### What this means for us, concretely

Paperclip's adapters differ (Claude Code has tool search; others may not). So we cannot rely on the *client* to save us. The server must ship the scaling fix itself:

1. **A first-class `siddhi_find_tools` tool** — BM25-ish keyword search over name + title + description + param names, returning the top matches. This is our own client-side tool search, which the docs explicitly bless ("Custom tool search implementation").
2. **A handful of always-hot tools kept prominent** — `siddhi_health`, `siddhi_pulse`, `siddhi_fleet`, `siddhi_find_tools`.
3. **Every tool annotated `readOnlyHint` correctly** so Paperclip's risk classifier and Claude's deferral heuristics both get truth.
4. **Group namespacing** — all tools already share `siddhi_`; the second segment is the resource, so a search for "employees" matches the whole family.

---

## 7. The three binding surfaces (same protocol, three configs)

| Surface | How a server is attached | Who executes tools | Where approval lives |
|---|---|---|---|
| **Messages API** | `mcp_servers[]` + `mcp_toolset` in `tools` | Anthropic's servers | `enabled` per tool |
| **claude.ai / Desktop / mobile** | Settings → Connectors → *Add custom connector* → paste URL, then OAuth or key | Claude's client | org per-tool `ask` / `blocked`, plus per-call prompts |
| **Claude Code** | `claude mcp add --transport http <name> <url> --header "Authorization: Bearer …"` or `.mcp.json` | Claude Code runtime | permission rules; `--strict-mcp-config` during Paperclip runs |

Claude Code scope precedence is **local > project > user**; Paperclip starts runs with `--strict-mcp-config` so *its own* connector-injected servers win over host dotfiles. That's why "add the server under Connectors" is the supported path, and editing `~/.claude.json` is not.

**What Claude's client does NOT support** (don't design around it): resource subscriptions, sampling, advanced/draft capabilities. Tools + text/image results + prompts + resources only. Our bridge is tools-only, which is exactly in-scope.

---

## 8. The pattern, restated as a checklist

A connector "works with the model" when all six are true:

1. `initialize` negotiates a version we both support ✔
2. `tools/list` returns every capability, each with a title, a keyword-first description, a real input schema, and honest annotations ✔
3. The catalog is **discoverable** at 113 items (search tool + namespace + hot set) ✔
4. `tools/call` executes and returns within the size/time budgets, truncating loudly ✔
5. Failures use the right channel (`isError` vs JSON-RPC error) ✔
6. Auth is a bearer key, and every mutating action is classified so the Owner's tap can gate it ✔

Anything short of all six is a connector that appears connected and then underperforms — the worst outcome, because it looks like the model is stupid.

---

## 9. SIDDHI translation — the decisions this research forces

| Decision | Value | Why |
|---|---|---|
| Transport | Streamable HTTP, single `/mcp`, POST+GET+DELETE | A1–A10 |
| Auth | `Authorization: Bearer $SIDDHI_MCP_KEY` | matches Paperclip's key flow; one-var rotation |
| Protocol version | accept `2025-06-18`, `2025-03-26`, `2025-11-25`; echo client's, else latest | A7–A8 |
| Session | `Mcp-Session-Id` issued on `initialize` only | A6 |
| Tool count | 113 route tools + `siddhi_find_tools` + `siddhi_endpoints` + `siddhi_call` | §6 |
| Deferral | annotate the hot 4 with `_meta["anthropic/alwaysLoad"]=true`; everything else deferrable | §6 |
| Result cap | 100,000 chars, `truncated:true` | §4 |
| Tool timeout | 120 s, then return a handle | §4 |
| Risk classification | `readOnlyHint` from HTTP method; `destructiveHint` from delete/wipe verbs; **never** lie downward | §3 |
| Tap Law | mutating outbound/spend/publish → staged into `siddhi_staged_ops`, fire only after the Owner taps | Tap Law |
| Governance | Paperclip: Read group **Allowed**, Write group **Ask first** | §5 gate 4 |

**The Tap Law is not in conflict with the research.** Claude's own docs recommend exactly this shape — *"Denylisting write or destructive tools is recommended when building read-only assistants, or when you want a human confirmation step before state changes."* Our bridge implements the "human confirmation step" as a durable row the Owner approves, which is strictly stronger than an in-chat prompt.

---

## 10. Open risks this research exposes

1. **Paperclip's action refresh can widen access.** *"A newly discovered action becomes active on discovery… so a refresh can widen what agents can call."* → after any bridge redeploy we must re-check the Write group is still `Ask first`.
2. **The shell exception.** *"Per-action settings govern tool calls through Paperclip's tool gateway. They do not govern commands an agent runs in its own workspace shell."* → an agent with shell access can bypass Ask-first by `curl`-ing the API directly. Mitigation: the bridge key is the only credential; Paperclip's sandbox does not hold it, and the API's own `/internal/*` stays basic-auth.
3. **Custom servers are "Unverified"** — a label about review, not function. Our bridge is first-party, so the honest label is "SIDDHI-run", and the Owner is the only user.
4. **Deferral is client-dependent.** Claude Code honours `_meta`; other adapters may not. Hence `siddhi_find_tools` as the server-side fallback.
5. **`openWorldHint`** should be `true` for any tool that reaches the open internet (web_search, eyes_look, zernio) — it tells the model the output is not deterministic.

---

## Sources

- MCP — Transports (Streamable HTTP, sessions, protocol-version header, 405/202 rules): https://modelcontextprotocol.io/specification/2025-06-18/basic/transports
- MCP — Tools (schema, annotations, structured content, error channels, security): https://modelcontextprotocol.io/specification/2025-06-18/server/tools
- MCP — Lifecycle (initialize → initialized, version negotiation): https://modelcontextprotocol.io/specification/2025-06-18/basic/lifecycle
- Claude — MCP connector (`mcp_servers` + `mcp_toolset`, allow/deny/defer, `mcp_tool_listing` pinning, response block types): https://platform.claude.com/docs/en/agents-and-tools/mcp-connector
- Claude — Tool search tool (30–50 tool cliff, 55k-token example, BM25 vs regex, `defer_loading`, 10k cap, custom search via `tool_reference`): https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool
- Claude — Build an MCP server (transports, auth types, DCR + callback URL, unsupported features, **150k char / 240 s** limits): https://claude.com/docs/connectors/building
- Claude Code — MCP (scopes, `--strict-mcp-config`, tool search default + `ENABLE_TOOL_SEARCH=auto` 10% threshold, `alwaysLoad`, `_meta["anthropic/alwaysLoad"]`, `mcp__server__tool` 128-char cap, 25k output tokens, idle timeout): https://code.claude.com/docs/en/claude-code/mcp
- Paperclip — Custom MCP servers (three entry points, Unverified label, "refresh can widen access"): https://docs.paperclip.ing/connectors/custom-mcp-servers/
- Paperclip — Action permissions (Allowed / Ask first / Off, read/write/destructive classification, annotation-is-authoritative, **shell exception**): https://docs.paperclip.ing/connectors/action-permissions/
- Paperclip — Add an MCP server to an agent (connectors vs adapter-runtime path, per-agent scoping): https://docs.paperclip.ing/how-to/add-mcp-server-to-agent/
