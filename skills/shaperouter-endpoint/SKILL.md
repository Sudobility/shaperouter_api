---
name: shaperouter-endpoint
description: Use when building, invoking, debugging, or auditing a ShapeRouter structured-output LLM endpoint. Trigger on /shaperouter-endpoint, "create an AI endpoint", "turn this prompt into an API", "I need structured JSON from an LLM", "extract fields from these documents", "classify this with an LLM endpoint", "call my shaperouter endpoint", "test my endpoint", "my endpoint returns the wrong shape", "why is my endpoint returning 401/404/429", "what are my endpoints costing", or "audit my shaperouter setup".
---

# ShapeRouter Endpoint

Build and operate ShapeRouter endpoints. A ShapeRouter endpoint is one LLM
interaction published as a REST URL: you store a provider key, define
instructions plus an output JSON Schema, and callers POST plain data to a stable
URL and get schema-conformant JSON back with token, latency, and cost accounting.

## Architecture

```
caller  →  POST /api/v1/ai/:organizationPath/:projectName/:endpointName   (project API key)
              ↓
        ShapeRouter API   builds the prompt from instructions + context + output schema,
                         calls the provider with its native structured-output mode,
                         records a usage row, returns { output, usage }
              ↓
        OpenAI · Anthropic · Gemini · Groq · Mistral · xAI · DeepSeek ·
        Perplexity · Cohere · any OpenAI-compatible server (lm_studio)
```

Object hierarchy: **entity** (tenant, addressed by `entitySlug`) → **LLM provider
keys** + **projects** (one caller-facing `sk_live_...` key each) → **endpoints**.

## MCP Server Used

The **ShapeRouter** MCP server, hosted by the API itself at `{{MCP_URL}}`: 64
tools, one per REST route plus the documentation tool. Nothing runs locally and
there is nothing to configure.

| Group | Tools |
|---|---|
| Docs | `describe_shaperouter_api` (sections: overview, routes, data-model, examples, errors, providers) |
| Identity & keys | `get_current_user`, `list_api_keys`, `get_api_key`, `create_api_key`, `reveal_api_key`, `update_api_key`, `delete_api_key` |
| Entity keys | `list_entity_api_keys`, `create_entity_api_key`, `update_entity_api_key`, `revoke_entity_api_key` |
| Health | `check_api_health`, `get_api_info` |
| Providers | `list_providers`, `get_provider`, `list_provider_models` |
| Invocation | `invoke_endpoint`, `preview_endpoint_prompt` |
| Entities | `list_entities`, `get_entity`, `create_entity`, `update_entity`, `delete_entity`, `list_entity_members`, `update_member_role`, `remove_entity_member`, `list_entity_invitations`, `invite_member`, `renew_invitation`, `cancel_invitation`, `list_my_invitations`, `accept_invitation`, `decline_invitation` |
| LLM keys | `list_llm_keys`, `get_llm_key`, `create_llm_key`, `update_llm_key`, `delete_llm_key` |
| Projects | `list_projects`, `get_project`, `create_project`, `update_project`, `delete_project`, `get_project_api_key`, `refresh_project_api_key` |
| Endpoints | `list_endpoints`, `get_endpoint`, `create_endpoint`, `update_endpoint`, `delete_endpoint` |
| Ops | `get_analytics`, `get_rate_limits`, `get_rate_limit_history`, `get_storage_config`, `set_storage_config`, `update_storage_config`, `delete_storage_config` |
| User | `get_user_info`, `get_user_subscription`, `get_user_settings`, `update_user_settings` |
| Self-hosted providers | `get_provider_client_ip`, `sync_provider_ip` (entity-key connections only) |

If these tools are unavailable, the MCP server is not connected. Tell the user to
enable the ShapeRouter plugin (downloaded from the ShapeRouter app), or to add
`{{MCP_URL}}` as an HTTP MCP server in their client, and stop.

## Prerequisites: Check Before Doing Anything

Stop at the first missing item and prompt the user. Never invent an entity slug,
project name, or key.

### 1. A signed-in connection

The first tool call makes the MCP client open a browser page in the ShapeRouter
web app, where the user signs in and approves the connection. There is no key to
paste and nothing to store: if a tool reports that authorization is needed, ask
the user to complete the sign-in page and retry.

Call `get_current_user` to confirm it worked and report which account the
session belongs to (`auth_method: "firebase"` for a signed-in session).

If the call fails with a server error, call `check_api_health`. An HTTP `503`
means the API is up but its database is unreachable: report that and stop.

**Headless alternative.** A client that cannot open a browser (CI, an unattended
agent) connects to `{{MCP_URL}}` with an `X-API-Key` header carrying an entity
API key (`shrouteent_...`) or a personal API key (`shroute_...`). An entity key acts
as the *workspace*: it cannot use the user, member, invitation, or rate-limit
tools, and cannot manage API keys (all answer `403`), and `get_current_user`
itself is refused. A personal key acts as the user but cannot create or reveal
personal API keys. See `references/authentication.md` and the
`shaperouter-providers` skill.

Never echo a key into a file, a commit, or a summary.

### 2. Entity slug

Call `list_entities` and use the returned `entitySlug`. If there are several and
the user has not said which, ask. Every workspace tool takes `entitySlug`
explicitly; there is no default.

### 3. Project API key for invocation (Flow B, and verification in Flow A)

`invoke_endpoint` and `preview_endpoint_prompt` do not use the signed-in
session: they authenticate with the project API key (`sk_live_...`). Fetch it
with `get_project_api_key({ entitySlug, projectId })` and pass it as their
`apiKey` argument. Keep it in working memory for the session; do not print it
unless the user asks for the key itself.

## Determine What the User Wants

| User says | Flow |
|---|---|
| "create an endpoint", "turn this prompt into an API", "extract structured data from X" | **Flow A: Build an endpoint** |
| "call it", "test my endpoint", "run this input through it" | **Flow B: Invoke** |
| "it returns 401/404/429", "the output is wrong", "it ignores my instructions" | **Flow C: Debug** |
| "what am I spending", "audit my setup", "am I near my limits" | **Flow D: Audit** |

If unclear, ask which of the four they want rather than assuming.

---

## Flow A: Build an Endpoint

### Step 1: Pin down the payloads

Before touching the API, write down the two payloads and confirm them with the
user. Everything else follows from these.

1. **Input** — the exact JSON the caller will send. Field names matter: they are
   rendered into the prompt as `- field_name: value` lines, so name them the way
   you would label them for a person.
2. **Output** — the exact fields wanted back, their types, which are required, and
   which should be constrained to a fixed set of values.
3. **Volume and latency** — a handful of calls a day or thousands an hour; this
   drives model choice and the rate limit tier.

Show the user a concrete pair before creating anything:

> Callers will send:
> ```json
> { "text": "You billed me twice this month and support never replied." }
> ```
> and get back:
> ```json
> { "category": "billing", "sentiment": "negative", "urgency": 4,
>   "summary": "Customer was double-charged and received no support response." }
> ```
> Is that the shape you want?

Read `references/schema-design.md` before drafting the output schema — schema
quality is what decides whether the endpoint works. Two payload keys are reserved
and must not be used as input fields: `context` and `web_search`.

### Step 2: Provider key

`list_llm_keys` — reuse an active key for the provider you want. If none fits,
create one:

```
create_llm_key({ entitySlug: "acme", key_name: "Prod Anthropic", provider: "anthropic", api_key: "sk-ant-..." })
```

Never invent a provider key. If the user has not supplied one, ask. For a
self-hosted server use `provider: "lm_studio"` with `endpoint_url` instead of
`api_key`.

### Step 3: Model

`list_provider_models({ provider })`, then pick a model whose `capabilities` cover
what the task needs — `visionInput` for images, `audioInput` for audio,
`webSearch` for search-grounded answers — and whose `pricing` fits the volume.
`references/model-selection.md` has the decision rules. Leave `model` unset to
take the provider default.

Do not skip this step when the task involves media: sending an image to a model
without `visionInput` fails at invocation time.

### Step 4: Project

`list_projects` — reuse, or create one. The project name becomes part of the
public URL and must be lowercase alphanumeric with interior hyphens:

```
create_project({ entitySlug: "acme", project_name: "support-tools", display_name: "Support Tools" })
```

### Step 5: Create the endpoint

Read `references/creating-endpoints.md` for the full field reference and six
worked recipes (text classification, multi-field input, image extraction, GET
endpoints, audio transcription, generated media). The canonical shape:

```
create_endpoint({
  entitySlug: "acme",
  projectId: "b2d4...",                    // from Step 4
  endpoint_name: "classify-ticket",        // URL slug: lowercase, hyphens
  display_name: "Classify Support Ticket",
  llm_key_id: "8f1c...",                   // from Step 2
  model: "claude-sonnet-4-6-20260217",     // from Step 3; omit for the provider default
  context: "You triage support tickets for a B2B SaaS company.",
  instructions: "Classify the ticket, judge sentiment, rate urgency, and summarize it in one sentence.",

  // Documents the payload from Step 1
  input_schema: {
    type: "object",
    properties: {
      text: { type: "string", description: "Raw ticket body as the customer wrote it" }
    },
    required: ["text"]
  },

  // Shapes the answer — this is what makes the endpoint structured
  output_schema: {
    type: "object",
    properties: {
      category:  { type: "string", enum: ["billing", "bug", "feature", "other"] },
      sentiment: { type: "string", enum: ["positive", "neutral", "negative"] },
      urgency:   { type: "integer", minimum: 1, maximum: 5,
                   description: "1 = can wait weeks, 3 = normal, 5 = production down" },
      summary:   { type: "string", description: "One sentence, under 30 words" }
    },
    required: ["category", "sentiment", "urgency", "summary"]
  }
})
```

Field roles, in the order they matter:

- `output_schema` — the contract. Enums for anything the caller branches on,
  `description` on anything ambiguous, everything needed listed in `required`.
  Omit it and the API falls back to an unconstrained object: still JSON, but the
  field names drift from call to call.
- `instructions` — the task to perform. Do not restate the output format here; the
  schema already carries it.
- `context` — standing background true for every call.
- `input_schema` — the payload contract you publish to callers. The API stores and
  returns it but does **not** reject payloads that violate it, so treat it as
  documentation rather than a guard.
- `http_method` — leave as POST unless the caller genuinely can only issue a GET.
  A mismatch at call time is a `405`.
- `temperature` — 0-2, and omitted by default, which leaves the choice to the
  provider. Set it only when the endpoint's job says which end it wants: an
  extraction or classification endpoint wants 0, where the same input returning
  the same answer is the feature, and a generative one wants a high value,
  where two calls on one prompt returning the same text is the complaint. A
  structured endpoint at a high temperature still has to satisfy its schema, so
  raise it and re-run `invoke_endpoint` before trusting it.

For media in or out, set the extra fields covered in
`references/creating-endpoints.md`: media rides inside the normal payload as a
data URL or `gs://` URL, and generated media needs `expects_media_output` plus
`output_media_format`.

### Step 6: Verify before declaring success

1. `get_project_api_key` for the project. Both tools below take it as `apiKey`.
2. `preview_endpoint_prompt` with realistic input — free, no LLM call. Read what
   the model will actually be told. If the schema requirements look vague there,
   fix the schema now. Then `invoke_endpoint` with the same input.
3. Check the response against the schema field by field. If a required field is
   missing or a value is wrong, go to Flow C rather than shipping it.

### Step 7: Report

> **Endpoint live: {display_name}**
>
> `POST {{API_URL}}/api/v1/ai/{entitySlug}/{projectName}/{endpointName}`
> Auth: `Authorization: Bearer sk_live_...`
>
> Sample response:
> ```json
> {sample output}
> ```
>
> Cost: ~{estimated_cost_cents} cents per call · latency {latency_ms}ms · model {model}
>
> Want me to lock it to specific IPs, or wire up a client snippet?

Show the full `sk_live_...` key only if the user asked for it.

---

## Flow B: Invoke an Endpoint

1. `list_projects` then `list_endpoints` to resolve names, unless the user gave
   both. Note each endpoint's `http_method` — a mismatch is a `405`.
2. Get the project API key (prerequisite 3).
3. `invoke_endpoint({ organizationPath, projectName, endpointName, apiKey, input })`,
   where `organizationPath` is the entity slug.
4. Report `output`, then `usage.estimated_cost_cents` and `usage.latency_ms`.

Five input fields are interpreted rather than passed to the model:

- `context` — a string that replaces the endpoint's stored system context for that
  call only. Use it to try a different framing without editing the endpoint.
- `web_search: false` — turns search off for that call. It cannot turn search on.
- `max_output_tokens` — a lower output ceiling for that call.
- `llm_provider` (with optional `llm_model`) — run that call on another provider
  the entity has an active key for, to compare models without editing the endpoint.

For a dry run that spends nothing, use `preview_endpoint_prompt` instead.

---

## Flow C: Debug

Read `describe_shaperouter_api({ section: "errors" })` and match the symptom.

### Configuration errors

| Symptom | Check |
|---|---|
| `401 Invalid API key` | Keys are scoped to one project. Confirm with `get_project_api_key`; a rotation invalidates old callers |
| `401 API key required` | The key must be in `Authorization: Bearer`, and must start with `sk_live_` |
| `404 Endpoint not found` | Could be a typo **or** `is_active: false`. Check `get_endpoint` and `get_project` |
| `405` | `http_method` on the endpoint does not match the verb used |
| `403` | The caller's IP is not in `ip_allowlist`; the IP comes from `X-Forwarded-For` / `X-Real-IP` |
| `429` | `get_rate_limits` — limits are per entity and shared by every endpoint under it |
| `500 LLM processing failed` | Read `details`. Usually an invalid, disabled, or exhausted provider key — verify with `list_llm_keys` |

### Output quality problems

1. `get_endpoint` — read the current `output_schema`, `instructions`, and `context`.
2. `preview_endpoint_prompt` with an input that fails. This is the single most
   useful step: it shows exactly what the model was told, at no cost.
3. Fix the most likely cause, in this order:
   - a field the model gets wrong has no `description` → add one
   - a field with open-ended values → constrain it with `enum`
   - a field that is sometimes missing → add it to `required`
   - instructions describe the output format → move that into the schema instead
   - the model is small or old → try a stronger one from `list_provider_models`
   - every call on one input returns the identical answer and the endpoint's job
     is to invent something → raise `temperature`; the reverse (an extraction
     that answers differently each time) is `temperature: 0`
4. Apply with `update_endpoint`, then re-run `invoke_endpoint` on the same input
   and confirm the fix. Change one thing at a time.

Note that `input_schema` is documentation: the API stores it but does not
currently reject payloads that violate it. Do not diagnose a bad payload as
"schema validation failed".

---

## Flow D: Audit

1. `list_entities`, then for the chosen entity: `list_llm_keys`, `list_projects`,
   and `list_endpoints` per project.
2. `get_analytics({ start_date, end_date })` — total requests, failures, tokens,
   and `total_estimated_cost_cents`, plus the same broken down by endpoint.
3. `get_rate_limits` for the current tier, limits, and usage;
   `get_rate_limit_history({ periodType: "day" })` for the trend.
4. Flag, with the evidence:
   - endpoints with no `output_schema` — they lose the structured-output guarantee
   - endpoints pointing at an inactive or deleted LLM key
   - endpoints with `output_media_format: "url"` while `get_storage_config` 404s
   - a high `failed_requests` share on any endpoint
   - spend concentrated in one endpoint, especially on an expensive model
   - usage approaching the tier limit
   - members with more privilege than they need, and stale pending invitations
5. Report a prioritized list of concrete fixes, each as the tool call that applies it.

Costs are estimates derived from published model pricing, not provider invoices —
say so when reporting them.

---

## Safety Rules

- **Never invent credentials.** No provider keys, no API keys, no
  `sk_live_` values. Ask.
- **Confirm before destructive calls.** `delete_endpoint`, `delete_project`,
  `delete_entity`, `delete_llm_key`, and `delete_storage_config` are irreversible.
  To pause an endpoint, prefer `update_endpoint({ is_active: false })`.
- **`refresh_project_api_key` breaks every existing caller immediately.** Only
  rotate on request, or on a suspected leak, and say so plainly first.
- **Do not echo secrets** into summaries or files. Show `sk_live_...` only when
  the user asked for the key itself.
- **Read before writing.** `get_endpoint` before `update_endpoint` — updates are
  partial, and overwriting a schema you have not read loses work.

## Error Handling

| Error | Response |
|---|---|
| The client asks to authorize, or every tool returns `401` | The sign-in was not completed or the session was revoked. Ask the user to approve the browser page, then retry |
| `401` from `invoke_endpoint` / `preview_endpoint_prompt` | `apiKey` is missing or belongs to another project. Fetch it with `get_project_api_key` |
| `Missing required argument "entitySlug"` | `list_entities` and pick, or ask which one |
| `403` on create/reveal of a personal API key | The connection uses an API key. These two need a signed-in session |
| `403` on user, member, invitation, or rate-limit tools | The connection uses an entity API key, which is limited to its own workspace |
| `403 Insufficient permissions` | The user's role in that entity is too low (writes need Manager or Owner; member management needs Owner) |
| `503` from `check_api_health` | API is up, database is not. Stop and report |
| `409 Organization path already taken` | Another user holds that path; pick a different one |
| Tools missing entirely | The MCP server is not connected. Enable the ShapeRouter plugin or add `{{MCP_URL}}` as an HTTP MCP server |

## References

- `references/authentication.md` — how the MCP connection signs in, the credential types, and API keys for headless use
- `references/creating-endpoints.md` — full `create_endpoint` field reference and six worked recipes, each pairing an input payload with its schemas and response
- `references/schema-design.md` — designing output schemas models actually satisfy
- `references/model-selection.md` — picking a provider and model from capabilities and pricing
- `describe_shaperouter_api({ section })` — the full API documentation served by the MCP server
