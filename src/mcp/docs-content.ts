/**
 * @fileoverview Markdown documentation exposed as MCP resources.
 *
 * These strings are the human/agent-readable description of the ShapeRouter API:
 * architecture, route reference, data model, worked examples, error handling,
 * and provider guidance, as served by this API's own MCP endpoint (resources and
 * the describe_shaperouter_api tool). KEEP IT IN SYNC WITH THE ROUTES: when a
 * route changes, the route reference here changes with it.
 */

export const OVERVIEW_MD = `# ShapeRouter API — Overview

ShapeRouter turns an LLM prompt into a **versioned REST endpoint that returns
schema-conformant JSON**. You configure an endpoint once (provider key, model,
instructions, system context, input schema, output schema); callers then POST
(or GET) plain data to a stable URL and get structured JSON back, plus token,
latency, and cost accounting.

- API: Hono on Bun, PostgreSQL (\`shaperouter\` schema) via Drizzle ORM
- Base path: \`/api/v1\` (the banner and health check live outside it)
- Production base URL: \`https://api.shaperouter.com\`
- MCP endpoint: \`/mcp\` on the same origin (Streamable HTTP). The tools of this
  MCP server call the routes below in-process, so a tool can do exactly what
  its route allows the connected caller to do.
- Supported providers: OpenAI, Anthropic, Google Gemini, Mistral, Cohere, Groq,
  xAI, DeepSeek, Perplexity, any OpenAI-compatible server via \`lm_studio\`, and
  Jev (TypeSafe AI) -- see the provider table below, since Jev only answers
  boolean/enum output schema fields, not arbitrary structured JSON

## The object hierarchy

\`\`\`
User (Firebase account)
└── Personal API keys   shroute_... credentials for CLIs and scripts acting as the user

Entity (tenant: personal workspace or organization, identified by entitySlug)
├── Entity API keys     shrouteent_... credentials acting as the workspace itself
├── LLM API keys        provider credentials, encrypted at rest
├── Storage config      optional GCS/S3 bucket for generated media
└── Projects            one caller-facing API key each (sk_live_...)
    └── Endpoints       model + schemas + instructions + access control
        └── Usage analytics   one row per invocation (success or failure)
\`\`\`

\`entitySlug\` (1–12 chars) is the tenant key in every admin URL, and it is also
the \`organizationPath\` segment of the public AI URL.

## Connecting to the MCP server

The MCP server is hosted by the API itself; there is nothing to install or
configure locally and no credential file.

- **Sign in (default).** On first use the MCP client opens a browser page in the
  ShapeRouter web app. The user signs in there and approves the connection; from
  then on every tool acts as that user, with the same reach as the dashboard
  (\`auth_method: "firebase"\` in \`get_current_user\`). This is the most capable
  mode: it is the only one that can create or reveal personal API keys.
- **API key (headless).** A client that cannot open a browser (CI, a script)
  connects with an \`X-API-Key\` header instead: an entity key (\`shrouteent_...\`)
  to act as one workspace, or a personal key (\`shroute_...\`) to act as a user.
  The key is forwarded unchanged to the routes, which apply their usual rules.

AI invocation is separate from both: \`invoke_endpoint\` and
\`preview_endpoint_prompt\` authenticate with the **project** API key, passed as
their \`apiKey\` argument (get it with \`get_project_api_key\`).

## Authentication schemes

| Route family | Credential | Header |
|---|---|---|
| \`/api/v1/ai/*\` | Project API key \`sk_live_...\` | \`Authorization: Bearer sk_live_...\` (or \`?api_key=\`) |
| \`/api/v1/providers/*\`, \`/health\`, \`/\` | none | — |
| everything else | Signed-in user | \`Authorization: Bearer <firebase-id-token>\` (or an MCP session) |
| everything else | Personal API key \`shroute_...\` | \`X-API-Key: shroute_...\` |
| \`/api/v1/entities/*\` only | Entity API key \`shrouteent_...\` | \`X-API-Key: shrouteent_...\` |

**Three different key types.** A *project* key (\`sk_live_...\`) lets anyone invoke
the endpoints of one project. A *personal* key (\`shroute_...\`) authenticates its
owner against the admin routes, carrying exactly the access that user has, across
every entity they belong to. An *entity* key (\`shrouteent_...\`) authenticates as one
workspace with manager-level permissions: it can manage that entity's provider
keys, projects, endpoints, and storage, but not members, invitations, rate-limit
or user routes, and it cannot create, rename, or revoke API keys. The prefix is
what routes an incoming credential.

A signed-in user and a personal key behave identically on the admin routes: every
handler sees the same \`userId\`, \`userEmail\`, and \`siteAdmin\`. Two operations
are the exception — creating and revealing personal API keys require a signed-in
user, so a leaked key cannot mint further credentials.

API keys do not expire, which is what makes non-browser clients (CLIs, cron jobs)
practical; Firebase ID tokens expire in about an hour, and an MCP session
refreshes itself.

Anonymous Firebase users are rejected. Verified tokens are cached for ~5 minutes,
so a revoked token can remain usable for up to that long.

On GET AI requests every query parameter becomes part of the endpoint input —
including \`api_key\` and \`testMode\` if you put them there. Prefer the
\`Authorization\` header for GET endpoints.

## Response envelope

Every response, success or failure, is wrapped:

\`\`\`json
{ "success": true,  "data": { }, "timestamp": "2026-08-17T10:00:00.000Z" }
{ "success": false, "error": "Project not found", "timestamp": "..." }
\`\`\`

LLM execution failures add a \`details\` object with provider-specific diagnostics.

## Request lifecycle for \`POST /api/v1/ai/:organizationPath/:projectName/:endpointName\`

1. Resolve the entity by slug, then the active project by name.
2. Validate the project API key (timing-safe comparison against the encrypted key).
3. Resolve the active endpoint by name; enforce its IPv4 allowlist if set.
4. Enforce \`http_method\` — a mismatch is \`405\`.
5. Read input: JSON body for POST, query parameters for GET.
6. Enforce per-entity rate limits from the RevenueCat entitlement (site-admin-owned
   entities are exempt; skipped entirely when RevenueCat is not configured).
7. Extract media from the input (data URLs, \`gs://\` URLs), convert unsupported
   image formats to PNG, and validate the model's capabilities.
8. Build the prompt: system context + instructions + schema-derived output
   requirements, then call the provider with its native structured-output mode.
9. Record a usage-analytics row (tokens, latency, estimated cost) and return
   \`{ output, usage, truncated?, generated_media? }\`.

## Structured output strategy per provider

| Provider | Mechanism |
|---|---|
| OpenAI, Groq, Mistral, xAI, DeepSeek, Perplexity, Cohere | function calling (\`tools\` + \`tool_choice\`) |
| Anthropic | \`tool_use\` |
| Gemini | native \`responseMimeType: application/json\` + \`responseSchema\` |
| LM Studio / custom | prompt instructions + multi-format JSON extraction |

## Reserved input fields

Five field names in the input payload are interpreted rather than passed to the model:

- \`context\` — a non-empty string overrides the endpoint's configured system context for that call.
- \`web_search\` — \`false\` disables web search for that call. It can only turn search
  *off*; an endpoint without \`web_search\` enabled cannot opt in per request.
- \`max_output_tokens\` — a lower output ceiling for that call. A malformed value is a \`400\`.
- \`llm_provider\` / \`llm_model\` — run that call on another provider the entity has
  an active key for. An invalid provider is a \`400\`; an omitted \`llm_model\` takes
  the provider's default model; \`llm_model\` alone is ignored. On \`/prompt\`,
  \`llm_provider\` adds a \`request\` object describing the exact provider call
  (no key is resolved for it).

## Limits and constraints

- Request body limit: 50 MB (base64 media payloads count against it).
- \`entitySlug\`: 1–12 characters.
- \`project_name\` / \`endpoint_name\`: lowercase alphanumeric with interior hyphens.
- \`organization_path\` (user settings): letters, numbers, and underscores only.
- \`instructions\` and \`context\`: 10,000 characters each.
- Media input accepts data URLs and \`gs://\` URLs only — plain \`http(s)\` URLs are
  rejected to prevent SSRF.
- Generated media returned as \`url\` is stored in the entity's bucket with signed
  URLs that expire after 7 days.`;

export const ROUTES_MD = `# ShapeRouter API — Route Reference

Auth legend: **none** = public · **user** = signed-in user (Firebase ID token or
an MCP session) · **key** = personal API key (\`shroute_...\`) · **entity key** =
entity API key (\`shrouteent_...\`).
Unless a row says otherwise, **user** routes also accept a personal key, and
routes under \`/api/v1/entities/:entitySlug/...\` also accept that entity's key
with manager-level permissions.

Every route below has one MCP tool, named in the last column.

## Banner and health (outside \`/api/v1\`)

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/\` | none | \`{ name, version, status }\` | \`get_api_info\` |
| GET | \`/health\` | none | Liveness and database check in one; \`503\` when the database is unreachable | \`check_api_health\` |

## Public — AI invocation

\`:organizationPath\` is the entity slug; \`:projectName\` and \`:endpointName\` are
slugs, not UUIDs. The endpoint's configured \`http_method\` decides which verb is
accepted; the other returns \`405\`.

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET/POST | \`/api/v1/ai/:organizationPath/:projectName/:endpointName\` | project key | Execute the endpoint → \`{ output, usage, truncated?, generated_media? }\` | \`invoke_endpoint\` |
| GET/POST | \`/api/v1/ai/:organizationPath/:projectName/:endpointName/prompt\` | project key | Build the prompt without calling the LLM → \`{ prompt, request? }\` | \`preview_endpoint_prompt\` |

Optional query parameter \`testMode=true\` resolves entitlements against RevenueCat
sandbox purchases. On GET endpoints it also lands in the input payload.

## Public — provider catalog

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/providers\` | none | All providers (\`ProviderConfig[]\`), cached 1 h | \`list_providers\` |
| GET | \`/api/v1/providers/:provider\` | none | One provider; \`404\` when unknown | \`get_provider\` |
| GET | \`/api/v1/providers/:provider/models\` | none | \`{ provider, models: [{ id, capabilities, pricing }] }\` | \`list_provider_models\` |

## Entities

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities\` | user | Entities the caller belongs to, each with \`userRole\` | \`list_entities\` |
| POST | \`/api/v1/entities\` | user | Body \`{ displayName, entitySlug?, description? }\` → creator becomes owner | \`create_entity\` |
| GET | \`/api/v1/entities/:entitySlug\` | user | \`403\` when not a member | \`get_entity\` |
| PUT | \`/api/v1/entities/:entitySlug\` | user | Body \`{ displayName?, description?, avatarUrl? }\`; owner/manager | \`update_entity\` |
| DELETE | \`/api/v1/entities/:entitySlug\` | user | Owner; organizations only | \`delete_entity\` |

### Members

\`:memberId\` is the member's **Firebase UID**, not the membership row id.

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/:entitySlug/members\` | user | Requires membership | \`list_entity_members\` |
| PUT | \`/api/v1/entities/:entitySlug/members/:memberId\` | user | Body \`{ role }\` — \`owner\` \\| \`manager\` \\| \`member\`; owner only | \`update_member_role\` |
| DELETE | \`/api/v1/entities/:entitySlug/members/:memberId\` | user | Owner only | \`remove_entity_member\` |

### Invitations

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/:entitySlug/invitations\` | user | Pending invitations for the entity; owner only | \`list_entity_invitations\` |
| POST | \`/api/v1/entities/:entitySlug/invitations\` | user | Body \`{ email, role }\`; sends email, returns the accept \`token\`; owner only | \`invite_member\` |
| PUT | \`/api/v1/entities/:entitySlug/invitations/:invitationId\` | user | Renew (fresh 14-day expiry) and resend; owner only | \`renew_invitation\` |
| DELETE | \`/api/v1/entities/:entitySlug/invitations/:invitationId\` | user | Cancel; owner only | \`cancel_invitation\` |
| GET | \`/api/v1/invitations\` | user | Invitations addressed to the caller's email | \`list_my_invitations\` |
| POST | \`/api/v1/invitations/:token/accept\` | user | Join the entity | \`accept_invitation\` |
| POST | \`/api/v1/invitations/:token/decline\` | user | Decline | \`decline_invitation\` |

## Entity API keys

Keys that authenticate as the workspace (\`shrouteent_...\`). Only a hash is stored:
the plaintext appears once, in the create response. Create, update, and revoke
refuse an entity-key caller with \`403\`, so a leaked key cannot mint more.

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/:entitySlug/api-keys\` | user / entity key | Metadata only; any active member | \`list_entity_api_keys\` |
| POST | \`/api/v1/entities/:entitySlug/api-keys\` | user | \`{ key_name }\` → the full key, returned once; manager/owner | \`create_entity_api_key\` |
| PUT | \`/api/v1/entities/:entitySlug/api-keys/:keyId\` | user | \`{ key_name?, is_active? }\` (at least one); manager/owner | \`update_entity_api_key\` |
| DELETE | \`/api/v1/entities/:entitySlug/api-keys/:keyId\` | user | Permanent revocation; manager/owner | \`revoke_entity_api_key\` |

## LLM provider keys

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/:entitySlug/keys\` | user | \`LlmApiKeySafe[]\` — secrets never returned | \`list_llm_keys\` |
| GET | \`/api/v1/entities/:entitySlug/keys/:keyId\` | user | | \`get_llm_key\` |
| POST | \`/api/v1/entities/:entitySlug/keys\` | user | \`{ key_name, provider, api_key?, endpoint_url? }\`; \`lm_studio\` needs \`endpoint_url\`, all others need \`api_key\`; manager/owner | \`create_llm_key\` |
| PUT | \`/api/v1/entities/:entitySlug/keys/:keyId\` | user | \`{ key_name?, api_key?, endpoint_url?, is_active? }\`; manager/owner | \`update_llm_key\` |
| DELETE | \`/api/v1/entities/:entitySlug/keys/:keyId\` | user | Manager/owner | \`delete_llm_key\` |

### Self-hosted provider address sync

For an \`lm_studio\` provider on a connection with a dynamic IP. Both routes
require an **entity API key**: the entity comes from the key and the address
from the connection. Any other credential is refused with \`403\`.

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/self/providers/client-ip\` | entity key only | What the API sees as the caller's address; changes nothing | \`get_provider_client_ip\` |
| POST | \`/api/v1/entities/self/providers/sync-ip\` | entity key only | Point the entity's \`lm_studio\` provider URLs at the caller's IP → \`{ client_ip, updated, unchanged, skipped }\` | \`sync_provider_ip\` |

## Projects

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/:entitySlug/projects\` | user | | \`list_projects\` |
| GET | \`/api/v1/entities/:entitySlug/projects/:projectId\` | user | | \`get_project\` |
| POST | \`/api/v1/entities/:entitySlug/projects\` | user | \`{ project_name, display_name, description? }\`; generates the project API key | \`create_project\` |
| PUT | \`/api/v1/entities/:entitySlug/projects/:projectId\` | user | \`{ project_name?, display_name?, description?, is_active? }\` | \`update_project\` |
| DELETE | \`/api/v1/entities/:entitySlug/projects/:projectId\` | user | | \`delete_project\` |
| GET | \`/api/v1/entities/:entitySlug/projects/:projectId/api-key\` | user | \`{ api_key }\` — full decrypted key | \`get_project_api_key\` |
| POST | \`/api/v1/entities/:entitySlug/projects/:projectId/api-key/refresh\` | user | Rotate → \`{ api_key, api_key_prefix, api_key_created_at }\` | \`refresh_project_api_key\` |

## Endpoints

Base: \`/api/v1/entities/:entitySlug/projects/:projectId/endpoints\`

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`\` | user | List | \`list_endpoints\` |
| GET | \`/:endpointId\` | user | | \`get_endpoint\` |
| POST | \`\` | user | Requires \`endpoint_name\`, \`display_name\`, \`llm_key_id\` | \`create_endpoint\` |
| PUT | \`/:endpointId\` | user | Partial update; also \`is_active\` and \`ip_allowlist\` | \`update_endpoint\` |
| DELETE | \`/:endpointId\` | user | | \`delete_endpoint\` |

## Analytics

| Method | Path | Auth | Query | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/:entitySlug/analytics\` | user | \`start_date\`, \`end_date\` (\`YYYY-MM-DD\`), \`project_id\`, \`endpoint_id\` | \`get_analytics\` |

Returns \`{ aggregate, by_endpoint[] }\`.

## Rate limits

\`:rateLimitUserId\` is the entity slug (the tools call it \`entitySlug\`). These
routes are outside \`/entities/\`, so an entity key is refused.

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/ratelimits/:rateLimitUserId\` | user | Tiers, current entitlement, limits, and usage | \`get_rate_limits\` |
| GET | \`/api/v1/ratelimits/:rateLimitUserId/history/:periodType\` | user | \`periodType\` = \`hour\` \\| \`day\` \\| \`month\`, up to 100 entries | \`get_rate_limit_history\` |

Both accept \`?testMode=true\`.

## Storage (generated media)

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/entities/:entitySlug/storage\` | user | Safe config; \`404\` when unset | \`get_storage_config\` |
| POST | \`/api/v1/entities/:entitySlug/storage\` | user | Upsert with credentials | \`set_storage_config\` |
| PUT | \`/api/v1/entities/:entitySlug/storage\` | user | Partial update; credentials optional | \`update_storage_config\` |
| DELETE | \`/api/v1/entities/:entitySlug/storage\` | user | | \`delete_storage_config\` |

## Users and settings

The \`:userId\` in the path must be the caller's own UID (\`403\` otherwise). The
tools default it to the caller.

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/users/me\` | user | The authenticated caller: \`firebase_uid\`, \`email\`, \`siteAdmin\`, \`auth_method\`, \`display_name\` | \`get_current_user\` |
| GET | \`/api/v1/users/:userId\` | user | Profile plus \`siteAdmin\` | \`get_user_info\` |
| GET | \`/api/v1/users/:userId/subscriptions\` | user | RevenueCat subscription state; accepts \`?testMode=true\` | \`get_user_subscription\` |
| GET | \`/api/v1/users/:userId/settings\` | user | Returns generated defaults with \`is_default: true\` when unsaved | \`get_user_settings\` |
| PUT | \`/api/v1/users/:userId/settings\` | user | Upsert \`{ organization_name?, organization_path? }\`; \`409\` when the path is taken | \`update_user_settings\` |

## Personal API keys

Keys are scoped to a user, not an entity: a key carries exactly the access its
owner has. The \`:userId\` must be the authenticated caller.

| Method | Path | Auth | Notes | Tool |
|---|---|---|---|---|
| GET | \`/api/v1/users/:userId/api-keys\` | user | Metadata only, newest first | \`list_api_keys\` |
| POST | \`/api/v1/users/:userId/api-keys\` | **signed-in user only** | \`{ key_name }\` → the full \`shroute_...\` value | \`create_api_key\` |
| GET | \`/api/v1/users/:userId/api-keys/:keyId\` | user | Metadata for one key | \`get_api_key\` |
| GET | \`/api/v1/users/:userId/api-keys/:keyId/reveal\` | **signed-in user only** | \`{ api_key }\` — copy an existing key again | \`reveal_api_key\` |
| PUT | \`/api/v1/users/:userId/api-keys/:keyId\` | user | \`{ key_name?, is_active? }\` | \`update_api_key\` |
| DELETE | \`/api/v1/users/:userId/api-keys/:keyId\` | user | Permanent revocation | \`delete_api_key\` |

Create and reveal refuse a key-authenticated caller with \`403\`, so a leaked key
cannot mint further credentials or read its siblings.`;

export const DATA_MODEL_MD = `# ShapeRouter API — Data Model

Field names in API payloads are \`snake_case\` for ShapeRouter-owned resources
(projects, endpoints, keys, analytics, settings) and \`camelCase\` for the shared
entity resources (entities, members, invitations). This mirrors the two
underlying services and is not a documentation slip.

## Entity

\`\`\`ts
interface Entity {
  id: string;                                  // UUID
  entitySlug: string;                          // 1-12 chars; used in every admin URL
  entityType: "personal" | "organization";     // personal is auto-created, undeletable
  displayName: string;
  description: string | null;
  avatarUrl: string | null;
  createdAt: string;                           // ISO 8601
  updatedAt: string;
}

// GET /entities and GET /entities/:entitySlug add the caller's role:
interface EntityWithRole extends Entity { userRole: "owner" | "manager" | "member" }
\`\`\`

Roles: \`owner\` — full access including member management (organizations only);
\`manager\` — manage projects, endpoints, and keys (the default role in a personal
entity); \`member\` — read-only.

## EntityMember / EntityInvitation

\`\`\`ts
interface EntityMember {
  id: string; entityId: string;
  userId: string;                              // Firebase UID — this is the :memberId path param
  role: "owner" | "manager" | "member";
  isActive: boolean; joinedAt: string; createdAt: string; updatedAt: string;
  user?: { id: string; email: string | null; displayName: string | null };
}

interface EntityInvitation {
  id: string; entityId: string; email: string;
  role: "owner" | "manager" | "member";
  status: "pending" | "accepted" | "declined" | "expired";
  invitedByUserId: string;
  token: string;                               // used by /invitations/:token/accept
  expiresAt: string;                           // 14 days from creation or renewal
  acceptedAt: string | null; createdAt: string; updatedAt: string;
}
\`\`\`

## UserApiKey

A personal credential (\`shroute_...\`) that authenticates its owner against the
admin routes. Stored as a SHA-256 hash for lookup plus an AES-256-CBC encrypted
copy so the owner can reveal it again; the secret is never in a listing.

\`\`\`ts
interface UserApiKey {
  uuid: string;
  firebase_uid: string;                        // owner
  key_name: string;                            // e.g. "Claude Code on my laptop"
  key_prefix: string;                          // e.g. "shroute_ab12cd" — display only
  is_active: boolean;                          // false blocks the key without deleting it
  last_used_at: string | null;                 // ISO 8601; written at most every 5 minutes
  created_at: string | null;
  updated_at: string | null;
}

// POST .../api-keys returns the metadata plus the secret, once:
interface UserApiKeyCreated extends UserApiKey { api_key: string }

// GET .../api-keys/:keyId/reveal returns just:
interface UserApiKeyRevealed { api_key: string }

// GET /users/me — the only way a key-authenticated caller learns its own UID:
interface CurrentUser {
  firebase_uid: string;
  email: string | null;
  siteAdmin: boolean;
  auth_method: 'firebase' | 'api_key';
  display_name: string | null;
}
\`\`\`

## LlmApiKeySafe

The provider secret is AES-256-CBC encrypted at rest and never leaves the server.

\`\`\`ts
interface LlmApiKeySafe {
  uuid: string; entity_id: string;
  key_name: string;
  provider: "openai" | "anthropic" | "gemini" | "mistral" | "cohere"
          | "groq" | "xai" | "deepseek" | "perplexity" | "lm_studio" | "jev";
  has_api_key: boolean;                        // whether a secret is stored
  endpoint_url: string | null;                 // required for lm_studio
  is_active: boolean | null;                   // null means true
  created_at: string | null; updated_at: string | null;
}
\`\`\`

## Project

\`\`\`ts
interface Project {
  uuid: string; entity_id: string;
  project_name: string;                        // slug used in the public AI URL
  display_name: string;
  description: string | null;
  is_active: boolean | null;                   // false hides every endpoint (404 on invoke)
  api_key_prefix: string | null;               // e.g. "sk_live_ab" — first 12 chars, display only
  api_key_created_at: string | null;
  created_at: string | null; updated_at: string | null;
}
\`\`\`

The full key (\`sk_live_\` + 32 random bytes, base64url) is only returned by
\`GET .../api-key\` and \`POST .../api-key/refresh\`.

## Endpoint

\`\`\`ts
interface Endpoint {
  uuid: string; project_id: string;
  endpoint_name: string;                       // slug used in the public AI URL
  display_name: string;
  http_method: "GET" | "POST";                 // callers must match it or get 405
  llm_key_id: string;                          // UUID of an LlmApiKey
  model: string | null;                        // null uses the provider default
  input_schema: JsonSchema | null;             // documents the caller payload (see note below)
  output_schema: JsonSchema | null;            // drives structured output
  instructions: string | null;                 // the task (max 10k chars)
  context: string | null;                      // system context (max 10k chars)
  is_active: boolean | null;
  ip_allowlist: string[] | null;               // IPv4 only; null/empty = unrestricted
  expects_media_output: { audio?: boolean; image?: boolean; video?: boolean } | null;
  output_media_format: "base64" | "url" | null;
  transcription_extraction_model: string | null; // second pass for Whisper endpoints
  web_search: boolean;
  created_at: string | null; updated_at: string | null;
}
\`\`\`

Note on \`input_schema\`: the API stores and returns it, and the dashboard uses it to
generate forms and examples, but the invocation path does **not** currently reject a
payload that violates it. Treat it as the contract you publish to callers, not as a
server-side guard.

## Invocation response

\`\`\`ts
interface AiExecutionResponse {
  output: unknown;                             // conforms to output_schema
  usage: {
    tokens_input: number;
    tokens_output: number;
    latency_ms: number;
    estimated_cost_cents: number;
  };
  generated_media?: {                          // only for generative models
    type: "image" | "audio" | "video";
    mimeType: string;
    data: string;                              // base64 payload or signed URL
  }[];
}

interface AiPromptResponse { prompt: string }   // from the /prompt route
\`\`\`

## Usage analytics

One row is written per invocation, successes and failures alike.

\`\`\`ts
interface UsageAggregate {
  total_requests: number; successful_requests: number; failed_requests: number;
  total_tokens_input: number; total_tokens_output: number;
  total_estimated_cost_cents: number;          // cents
  average_latency_ms: number;
}
interface AnalyticsResponse {
  aggregate: UsageAggregate;
  by_endpoint: (UsageAggregate & { endpoint_id: string; endpoint_name: string })[];
}
\`\`\`

## Model capabilities and pricing

\`\`\`ts
interface ModelCapabilities {
  visionInput?: boolean; audioInput?: boolean; videoInput?: boolean;
  imageOutput?: boolean; audioOutput?: boolean; videoOutput?: boolean;
  webSearch?: boolean;
  mediaFormats?: {                             // accepted input encodings per media type
    imageFormats?: MediaInputFormat[];   // "url" | "base64" | "gcs" | "s3" | "file"
    audioFormats?: MediaInputFormat[]; videoFormats?: MediaInputFormat[];
  };
}

interface ModelPricing {                       // all values in cents
  input: number; output: number;               // per 1M tokens
  imageInput?: number; imageOutput?: number;   // per image
  audioInput?: number; audioOutput?: number;   // per minute
  videoInput?: number; videoOutput?: number;   // per minute
}
\`\`\`

\`undefined\` in \`ModelCapabilities\` means "unknown", not "unsupported".

## Rate limit tiers

Enforced per entity, resolved from the entity's RevenueCat entitlement.

| Entitlement | Display | Hourly | Daily | Monthly |
|---|---|---|---|---|
| \`none\` | Free | 10 | 120 | 1,800 |
| \`bandwidth_dev\` | Developer | 100 | 1,200 | 18,000 |
| \`bandwidth_pro\` | Pro | 800 | 10,000 | 150,000 |
| \`bandwidth_ultra\` | Ultra | unlimited | unlimited | unlimited |

Entities owned by a site admin are exempt, and rate limiting is skipped entirely
when the server has no RevenueCat key configured.

## Database tables (\`shaperouter\` PostgreSQL schema)

\`users\`, \`user_settings\`, \`user_api_keys\`, \`entities\`, \`entity_members\`,
\`entity_invitations\`, \`entity_storage_configs\`, \`llm_api_keys\`, \`projects\`,
\`endpoints\`, \`usage_analytics\`, \`rate_limit_counters\`.`;

export const EXAMPLES_MD = `# ShapeRouter API — Worked Examples

## 0. Authenticating

**From an MCP client.** Add the hosted MCP server (the ShapeRouter plugin does this
for you). The first tool call opens a browser page where you sign in to
ShapeRouter and approve the connection; nothing else needs configuring.

\`\`\`
get_current_user()
  -> { firebase_uid: "...", email: "you@example.com", auth_method: "firebase" }
\`\`\`

**Headless (CI, scripts).** Create an entity API key while signed in, then have the
headless client connect to the MCP endpoint, or call the REST API, with it as
\`X-API-Key\`:

\`\`\`
create_entity_api_key({ entitySlug: "acme", key_name: "CI deploy" })
  -> the key record plus the plaintext shrouteent_... secret
     // shown only here; store it in the CI secret store
\`\`\`

\`\`\`bash
curl https://api.shaperouter.com/api/v1/entities/acme/projects \\
  -H "X-API-Key: shrouteent_..."
\`\`\`

A personal key (\`shroute_...\`, from \`create_api_key\` or the dashboard under
Settings → Personal API Keys) works the same way and acts as you rather than as
one workspace:

\`\`\`bash
curl https://api.shaperouter.com/api/v1/users/me \\
  -H "X-API-Key: shroute_..."
# {"success":true,"data":{"firebase_uid":"...","auth_method":"api_key",...}}
\`\`\`

Creating or revealing a personal key needs a signed-in user — the API returns
\`403\` when a key-authenticated caller tries. Revoke with \`delete_api_key\` /
\`revoke_entity_api_key\`, or pause reversibly with \`is_active: false\`. Either
takes effect within 60 seconds (the API's key-lookup cache window).

## 1. End-to-end setup with MCP tools

\`\`\`
list_entities()
  -> [{ entitySlug: "acme", entityType: "organization", userRole: "owner", ... }]

create_llm_key({
  entitySlug: "acme",
  key_name: "Prod Anthropic",
  provider: "anthropic",
  api_key: "sk-ant-..."
})
  -> { uuid: "8f1c...", has_api_key: true }

create_project({
  entitySlug: "acme",
  project_name: "support-tools",
  display_name: "Support Tools"
})
  -> { uuid: "b2d4...", api_key_prefix: "sk_live_9f2" }

create_endpoint({
  entitySlug: "acme",
  projectId: "b2d4...",
  endpoint_name: "classify-ticket",
  display_name: "Classify Support Ticket",
  llm_key_id: "8f1c...",
  model: "claude-sonnet-4-6-20260217",
  context: "You triage support tickets for a B2B SaaS company.",
  instructions: "Classify the ticket, judge sentiment, and summarize it in one sentence.",
  input_schema: {
    type: "object",
    properties: { text: { type: "string", description: "Raw ticket body" } },
    required: ["text"]
  },
  output_schema: {
    type: "object",
    properties: {
      category:  { type: "string", enum: ["billing", "bug", "feature", "other"] },
      sentiment: { type: "string", enum: ["positive", "neutral", "negative"] },
      urgency:   { type: "integer", minimum: 1, maximum: 5 },
      summary:   { type: "string", description: "One sentence" }
    },
    required: ["category", "sentiment", "urgency", "summary"]
  }
})

get_project_api_key({ entitySlug: "acme", projectId: "b2d4..." })
  -> { api_key: "sk_live_..." }

preview_endpoint_prompt({
  organizationPath: "acme", projectName: "support-tools", endpointName: "classify-ticket",
  apiKey: "sk_live_...",
  input: { text: "You billed me twice this month and support never replied." }
})
  -> { prompt: "# Instructions\\n..." }        // no LLM call, no cost

invoke_endpoint({
  organizationPath: "acme", projectName: "support-tools", endpointName: "classify-ticket",
  apiKey: "sk_live_...",
  input: { text: "You billed me twice this month and support never replied." }
})
  -> {
       output: { category: "billing", sentiment: "negative", urgency: 4,
                 summary: "Customer was double-charged and got no support response." },
       usage: { tokens_input: 312, tokens_output: 48, latency_ms: 1180,
                estimated_cost_cents: 0.14 }
     }
\`\`\`

## 2. Calling the endpoint over HTTP

\`\`\`bash
# POST endpoint (default)
curl -X POST https://api.shaperouter.com/api/v1/ai/acme/support-tools/classify-ticket \\
  -H "Authorization: Bearer sk_live_..." \\
  -H "Content-Type: application/json" \\
  -d '{"text":"You billed me twice this month."}'

# Prompt preview - same auth, no LLM call
curl -X POST https://api.shaperouter.com/api/v1/ai/acme/support-tools/classify-ticket/prompt \\
  -H "Authorization: Bearer sk_live_..." \\
  -H "Content-Type: application/json" \\
  -d '{"text":"You billed me twice this month."}'

# GET endpoint (http_method: "GET") - input comes from query parameters.
# Keep the key in the header: on GET, query params are folded into the input.
curl -G https://api.shaperouter.com/api/v1/ai/acme/support-tools/classify-ticket \\
  -H "Authorization: Bearer sk_live_..." \\
  --data-urlencode "text=You billed me twice this month."
\`\`\`

TypeScript:

\`\`\`ts
const res = await fetch(
  "https://api.shaperouter.com/api/v1/ai/acme/support-tools/classify-ticket",
  {
    method: "POST",
    headers: {
      Authorization: \`Bearer \${process.env.SHAPEROUTER_PROJECT_API_KEY}\`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: ticketBody }),
  }
);
const { success, data, error } = await res.json();
if (!success) throw new Error(error);
console.log(data.output.category, data.usage.estimated_cost_cents);
\`\`\`

Python:

\`\`\`python
import os, requests

r = requests.post(
    "https://api.shaperouter.com/api/v1/ai/acme/support-tools/classify-ticket",
    headers={"Authorization": f"Bearer {os.environ['SHAPEROUTER_PROJECT_API_KEY']}"},
    json={"text": ticket_body},
    timeout=60,
)
payload = r.json()
if not payload["success"]:
    raise RuntimeError(payload["error"])
print(payload["data"]["output"])
\`\`\`

## 3. Per-request context override

\`context\` in the payload replaces the endpoint's stored system context for that
call only, and is stripped before the model sees the input:

\`\`\`json
{
  "text": "The pump seal failed after 3 weeks.",
  "context": "You triage warranty claims for industrial equipment."
}
\`\`\`

\`web_search: false\` in the payload disables search for that call on an endpoint
that has it enabled. It cannot enable search on an endpoint that does not.

## 4. Schema patterns

Document extraction:

\`\`\`json
{
  "type": "object",
  "properties": {
    "invoice_number": { "type": "string" },
    "issued_on":      { "type": "string", "format": "date" },
    "total_cents":    { "type": "integer", "minimum": 0 },
    "line_items": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "description": { "type": "string" },
          "quantity":    { "type": "integer" },
          "unit_cents":  { "type": "integer" }
        },
        "required": ["description", "quantity", "unit_cents"]
      }
    }
  },
  "required": ["invoice_number", "total_cents", "line_items"]
}
\`\`\`

Guidelines that materially improve output quality:

- Prefer \`enum\` over free text for anything you will branch on.
- Put a \`description\` on every non-obvious field — it becomes prompt instructions.
- List every field you actually need in \`required\`; optional fields get skipped.
- Use \`integer\` cents rather than floats for money.
- Keep nesting shallow; two or three levels is where most models stay reliable.

## 5. Multimodal input

Media travels inside the normal input payload as a data URL or a \`gs://\` URL.
Plain \`http(s)\` URLs are rejected (SSRF prevention). Check
\`list_provider_models\` first — the model must report \`visionInput\`, \`audioInput\`,
or \`videoInput\`.

\`\`\`json
{
  "receipt": "data:image/png;base64,iVBORw0KGgoAAA...",
  "note": "Extract the merchant and total."
}
\`\`\`

\`\`\`json
{ "recording": "gs://my-bucket/calls/2026-08-17/call-123.mp3" }
\`\`\`

SVG, TIFF, HEIC, BMP, and AVIF images are converted to PNG server-side. The whole
request body is capped at 50 MB, which is the practical ceiling for base64 media.

## 6. Media output

\`\`\`
update_endpoint({
  entitySlug: "acme", projectId: "b2d4...", endpointId: "e91a...",
  expects_media_output: { image: true },
  output_media_format: "url"
})
\`\`\`

With \`"url"\`, generated media is uploaded to the entity's configured bucket and
returned as a signed URL valid for 7 days — configure it first with
\`set_storage_config\`. With \`"base64"\` the bytes come back inline in
\`generated_media[].data\`.

## 7. Transcription (Groq Whisper) endpoints

Whisper models run a two-stage pipeline: transcription, then an optional
structured-extraction pass over the transcript.

\`\`\`
create_endpoint({
  entitySlug: "acme", projectId: "b2d4...",
  endpoint_name: "call-notes", display_name: "Call Notes",
  llm_key_id: "<groq-key-uuid>",
  model: "whisper-large-v3",
  transcription_extraction_model: "llama-3.3-70b-versatile",
  instructions: "Summarize the sales call and list the action items.",
  output_schema: {
    type: "object",
    properties: {
      summary:      { type: "string" },
      action_items: { type: "array", items: { type: "string" } }
    },
    required: ["summary", "action_items"]
  }
})
\`\`\`

## 8. Locking an endpoint down

\`\`\`
update_endpoint({
  entitySlug: "acme", projectId: "b2d4...", endpointId: "e91a...",
  ip_allowlist: ["203.0.113.10", "203.0.113.11"]
})
\`\`\`

Requests from other addresses get \`403\`. The client IP is taken from
\`X-Forwarded-For\` (first entry) or \`X-Real-IP\`, so the allowlist is only as
trustworthy as your proxy layer. Pass \`null\` or \`[]\` to remove the restriction.
Rotate a leaked project key with \`refresh_project_api_key\` — the old key stops
working immediately.

## 9. Watching cost and quota

\`\`\`
get_analytics({ entitySlug: "acme", start_date: "2026-08-01", end_date: "2026-08-17" })
get_rate_limits({ entitySlug: "acme" })
get_rate_limit_history({ entitySlug: "acme", periodType: "day" })
\`\`\`

\`total_estimated_cost_cents\` is an estimate from the model's published pricing,
not a provider invoice.`;

export const ERRORS_MD = `# ShapeRouter API — Errors and Troubleshooting

## Error envelope

\`\`\`json
{ "success": false, "error": "Endpoint not found", "timestamp": "2026-08-17T10:00:00.000Z" }
\`\`\`

When an LLM call itself fails the API adds provider diagnostics:

\`\`\`json
{
  "success": false,
  "error": "LLM processing failed: 401 Incorrect API key provided",
  "details": { "...": "provider-specific" },
  "timestamp": "..."
}
\`\`\`

Failed invocations are still recorded in usage analytics with the error message,
so \`get_analytics\` shows the failure count even when nothing was billed.

## AI invocation status codes

| Status | Meaning | Fix |
|---|---|---|
| 400 | Invalid request body | POST endpoints require valid JSON |
| 401 | Missing/invalid/malformed project API key | Key must be \`sk_live_...\`; fetch with \`get_project_api_key\` |
| 403 | Caller IP not in the endpoint's allowlist | Update \`ip_allowlist\`, or check the proxy's \`X-Forwarded-For\` |
| 404 | Entity, project, or endpoint not found — **or inactive** | Verify slugs; check \`is_active\` on both project and endpoint |
| 405 | Wrong HTTP method | Match the endpoint's \`http_method\` |
| 413 | Body over 50 MB | Shrink the media payload or use \`gs://\` input |
| 429 | Rate limit exceeded | Check \`get_rate_limits\`; upgrade the entitlement or wait for the window |
| 500 | LLM processing failed / server error | Read \`details\`; often a bad or exhausted provider key |

A \`404\` on invocation is deliberately ambiguous: an inactive project, an inactive
endpoint, and a typo all look identical from outside.

## Admin route status codes

| Status | Meaning |
|---|---|
| 401 | No credential at all, malformed header, expired token, anonymous user, or an unknown/deactivated API key |
| 403 | Not a member of the entity, insufficient role, \`:userId\` does not match the caller, or an API-key caller tried to create/reveal an API key |
| 404 | Entity, project, endpoint, key, or storage config not found |
| 409 | Conflict — duplicate \`organization_path\`, or a name already used in the entity |
| 500 | Server error; check the API logs |

Permission mapping: reads need membership; creating or editing projects,
endpoints, keys, and storage needs \`manager\` or \`owner\`; member and invitation
management needs \`owner\`.

## Frequent causes

**"Invalid API key" on a URL that looks right.** Project API keys are scoped to
one project. A key from a different project in the same entity fails, and so does
a key rotated after the caller was deployed.

**"Project API key not configured" (500).** The project row has no encrypted key —
call \`refresh_project_api_key\` to generate one.

**Output does not match the schema.** Add \`description\` text to the ambiguous
fields, tighten types with \`enum\`, and confirm the field really is in \`required\`.
Use \`preview_endpoint_prompt\` to see exactly what the model was told; it costs
nothing.

**Media rejected.** Only data URLs and \`gs://\` URLs are accepted — \`http(s)\` URLs
are refused to prevent SSRF. Also confirm via \`list_provider_models\` that the
model reports the matching input capability.

**Rate limited earlier than expected.** Limits are per **entity**, not per user or
per project, and every endpoint in the entity shares the same counters.

**Token accepted after being revoked.** Verified Firebase tokens are cached for
about five minutes.

**Health check returns 503.** \`GET /health\` failed its \`SELECT 1\`; the API
process is up but PostgreSQL is not reachable.

## MCP-side errors

Tool errors carry the route's own status and message
(\`ShapeRouter API error (HTTP 403): ...\`), so the tables above apply directly.

| Symptom | Meaning |
|---|---|
| The client asks you to sign in, or every tool returns \`401\` | The MCP session is missing or was revoked; reconnect and approve the sign-in page again |
| \`401 Invalid API key format\` / \`API key required\` from \`invoke_endpoint\` | \`apiKey\` was omitted or is not the project's key. Pass the \`sk_live_...\` value from \`get_project_api_key\` |
| \`403 This operation requires a Firebase ID token...\` | Creating or revealing personal API keys needs a signed-in session; this connection used an API key |
| \`403 Entity API keys cannot manage API keys...\` | Key lifecycle needs a signed-in user or a personal key |
| \`403\` on rate-limit, user, invitation, or other non-\`/entities/\` tools | The connection uses an entity API key, which is limited to its own entity's routes |
| \`403 This route requires an entity API key\` | \`get_provider_client_ip\` / \`sync_provider_ip\` only work on a connection made with an entity key |
| \`Missing required argument "entitySlug"\` | Pass the slug; \`list_entities\` shows the options |

A \`401\` on a call that previously worked with an API key usually means the key
was deleted or deactivated. A revoked key can also keep working for up to 60
seconds, the API's key-lookup cache window.`;

export const PROVIDERS_MD = `# ShapeRouter API — Providers and Models

The live catalog is served by the API (\`list_providers\`, \`get_provider\`,
\`list_provider_models\`) so it stays current without a client upgrade. Treat the
tools as the source of truth and this page as orientation.

## Providers

| id | Name | Notes |
|---|---|---|
| \`openai\` | OpenAI | Function calling; audio I/O; web search on supported models |
| \`anthropic\` | Anthropic | \`tool_use\` structured output; image input as base64 or URL |
| \`gemini\` | Google Gemini | Native \`responseSchema\`; image-capable preview models |
| \`mistral\` | Mistral AI | OpenAI-compatible surface |
| \`cohere\` | Cohere | OpenAI-compatible surface |
| \`groq\` | Groq | Fast inference; Whisper transcription pipeline |
| \`xai\` | xAI (Grok) | OpenAI-compatible surface |
| \`deepseek\` | DeepSeek | OpenAI-compatible surface |
| \`perplexity\` | Perplexity | Search-grounded Sonar models |
| \`lm_studio\` | LM Studio / Custom | Any OpenAI-compatible server; requires \`endpoint_url\`, accepts arbitrary model names |
| \`jev\` | Jev (TypeSafe AI) | Not a text generator -- answers pre-declared Choice/Score/Noul questions. Only usable when every output schema field is a boolean or a string with an \`enum\`; anything else (free text, numbers, arrays, nested objects) fails |

Internally, Mistral, Cohere, xAI, DeepSeek, and Perplexity are all driven through
the OpenAI-compatible provider implementation. Anthropic, Gemini, Groq, custom
servers, and Jev each have dedicated implementations.

## Choosing a model

1. \`list_provider_models({ provider })\` — returns \`{ id, capabilities, pricing }\`
   per model.
2. Check \`capabilities\` against what the endpoint needs: \`visionInput\`,
   \`audioInput\`, \`videoInput\`, \`imageOutput\`, \`audioOutput\`, \`videoOutput\`,
   \`webSearch\`. \`undefined\` means *unknown*, not unsupported — you verify it.
3. Check \`mediaFormats\` for the accepted encodings of each media type.
4. Compare \`pricing\`: \`input\`/\`output\` are cents per 1M tokens, image prices are
   per image, audio and video prices are per minute.
5. Set \`model\` on the endpoint, or leave it null to take the provider's
   \`defaultModel\`.

Capability validation runs at invocation time: sending an image to a model
without \`visionInput\`, or enabling media output a model cannot produce, fails the
request rather than silently degrading.

## Multimodal pipeline

1. Input is scanned for media — data URLs and \`gs://\` URLs. \`http(s)\` is refused
   (SSRF prevention).
2. Media is lifted out of the payload and replaced with placeholders in the text.
3. SVG, TIFF, HEIC, BMP, and AVIF images are converted to PNG via Sharp. Audio and
   video are never transcoded.
4. Model capabilities are validated against the requested media types.
5. Provider-specific content blocks are built (base64 blocks, image URLs,
   Gemini \`inlineData\`, ...).
6. Generated media is returned inline as base64, or uploaded to the entity's
   GCS/S3 bucket and returned as a 7-day signed URL, per \`output_media_format\`.

## Web search

\`web_search\` on an endpoint only applies to providers and models whose
capabilities report \`webSearch\` (OpenAI's Responses API, Perplexity's Sonar
family). A caller can pass \`web_search: false\` to turn it off for one request but
can never turn it on.

## Transcription

Groq Whisper models (\`whisper-large-v3\`, \`whisper-large-v3-turbo\`) transcribe
first and then, if \`transcription_extraction_model\` is set, run a second pass to
extract data matching the output schema from the transcript. Audio format support
is narrower than for text models — check \`mediaFormats.audioFormats\`.

## Self-hosted models

Store an \`lm_studio\` key with \`endpoint_url\` pointing at any OpenAI-compatible
server (LM Studio, vLLM, Ollama's compatible API). Any model name is accepted
since the server owns that namespace. Structured output falls back to prompt
instructions with multi-format JSON extraction, which is less reliable than
native function calling — keep those schemas small and flat.`;
