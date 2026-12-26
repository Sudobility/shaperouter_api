---
name: shaperouter-providers
description: Use when managing ShapeRouter LLM providers, projects, or endpoints at the workspace level - creating or rotating provider keys, creating/updating/deleting endpoints, wiring an endpoint to a provider, or managing the workspace's own API keys. Trigger on /shaperouter-providers, "add an OpenAI key to my workspace", "rotate the Anthropic key", "create an entity API key", "set up CI access to shaperouter", "point this endpoint at a different model", "list my providers", or "why is my endpoint 401/403".
---

# ShapeRouter Providers & Entity Keys

Manage a workspace's LLM provider keys, projects, endpoints, and its own API
keys through the ShapeRouter MCP server hosted at `{{MCP_URL}}`.

For designing and debugging an individual endpoint's schema and prompt, use the
`shaperouter-endpoint` skill instead. This one is about workspace credentials
and the objects that hold them.

## Connecting

The MCP server is part of the ShapeRouter API; nothing runs locally and there is
nothing to configure. On first use the client opens a browser page where the
user signs in to ShapeRouter and approves the connection. After that the tools act
as that user. Call `get_current_user` to confirm the account, then
`list_entities` to find the `entitySlug` every workspace tool takes.

If the tools are missing, the MCP server is not connected: ask the user to
enable the ShapeRouter plugin (or add `{{MCP_URL}}` as an HTTP MCP server) and
stop.

### Headless alternative: an entity API key

For CI jobs, scripts, and unattended agents that cannot open a browser, connect
with an **entity API key** in an `X-API-Key` header:

```json
{
  "mcpServers": {
    "shaperouter": {
      "type": "http",
      "url": "{{MCP_URL}}",
      "headers": { "X-API-Key": "${SHAPEROUTER_ENTITY_API_KEY}" }
    }
  }
}
```

An entity key (`shrouteent_...`) authenticates as the *entity*, not as a person,
so automation keeps working when the member who created it leaves. Create one
with `create_entity_api_key` while signed in (or in the dashboard under API
Keys). It is shown exactly once: the server stores only a hash, so a lost key is
rotated, never recovered.

The credentials, so they are not mixed up:

| Credential | Looks like | Authenticates as | Used for |
|---|---|---|---|
| Signed-in session | (handled by the MCP client) | a user | everything; the default |
| Entity API key | `shrouteent_...` | the entity | headless access to one workspace |
| Personal API key | `shroute_...` | a user | headless access as a person |
| Project API key | `sk_live_...` | a caller | invoking a published endpoint (`apiKey` argument) |

## What an entity key may do

Manager-level over its own entity: manage provider keys, projects, endpoints,
storage, and read analytics. It **cannot**:

- reach user, member, invitation, or rate-limit tools
- create, rename, or revoke entity API keys: a leaked key must not mint more
  of itself

Both come back as `403`. That is the design, not a misconfiguration: those need
a signed-in session (or a personal key).

Only an entity-key connection can use `get_provider_client_ip` and
`sync_provider_ip`, which point the workspace's self-hosted `lm_studio`
providers at the caller's current IP address.

## Workflow: publish an endpoint

```
list_entities                  → the entitySlug to work in
list_providers                 → pick a vendor (public)
create_llm_key                 → store that vendor's secret (encrypted at rest)
list_projects / create_project → the project owns the caller-facing sk_live_ key
create_endpoint                → instructions + output_schema + llm_key_id
get_project_api_key            → the key invoke_endpoint needs
invoke_endpoint                → test it, passing that key as apiKey
```

`llm_key_id` is a `uuid` from `list_llm_keys`. `output_schema` is the JSON Schema
the response must satisfy: the API drives the provider's native
structured-output mode with it. `endpoint_name` must be lowercase alphanumeric
with optional hyphens and becomes the last URL segment of
`{{API_URL}}/api/v1/ai/<entitySlug>/<project_name>/<endpoint_name>`.

## Rules

- **Read before you write.** `list_llm_keys` and `list_endpoints` before
  creating anything: duplicate `endpoint_name`s inside a project are rejected,
  and a stale `llm_key_id` produces an endpoint that fails on first call.
- **Never echo a secret.** Provider keys are write-only; the API returns
  `has_api_key: boolean`. Do not print a `shrouteent_`/`shroute_`/`sk_live_` value
  into a commit, a file, or a summary. When `create_entity_api_key` returns
  one, show it once so the user can store it, and say it cannot be shown again.
- **Renames break callers.** Changing `endpoint_name` or `project_name` changes
  the public URL. Say so first, and prefer creating a new endpoint.
- **Deletes cascade.** `delete_project` removes every endpoint under it;
  `delete_llm_key` leaves endpoints pointing at nothing. Re-point them first
  with `update_endpoint`.
- **Prefer deactivation to revocation.** `update_entity_api_key` with
  `is_active: false` is reversible; `revoke_entity_api_key` is not.
- **Diagnose in order.** `check_api_health` (is the service up?), then
  `get_current_user` (who is this connection? it fails with `403` on an
  entity-key connection, which is itself the answer), then the error: `401`
  means no/invalid credential, `403` means the credential is valid but not
  allowed here, `404` means wrong entity slug or id.

## Tools

| Group | Tools |
|---|---|
| Diagnostics | `check_api_health`, `get_api_info`, `get_current_user`, `describe_shaperouter_api` |
| Providers | `list_providers`, `get_provider`, `list_provider_models` |
| Provider keys | `list_llm_keys`, `get_llm_key`, `create_llm_key`, `update_llm_key`, `delete_llm_key` |
| Self-hosted providers | `get_provider_client_ip`, `sync_provider_ip` (entity-key connections only) |
| Projects | `list_projects`, `get_project`, `create_project`, `update_project`, `delete_project`, `get_project_api_key`, `refresh_project_api_key` |
| Endpoints | `list_endpoints`, `get_endpoint`, `create_endpoint`, `update_endpoint`, `delete_endpoint` |
| Invocation | `invoke_endpoint`, `preview_endpoint_prompt` |
| Entity keys | `list_entity_api_keys`, `create_entity_api_key`, `update_entity_api_key`, `revoke_entity_api_key` |
| Storage | `get_storage_config`, `set_storage_config`, `update_storage_config`, `delete_storage_config` |
