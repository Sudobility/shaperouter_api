# Authentication

## How this MCP server authenticates

The ShapeRouter MCP server is hosted by the API itself at `{{MCP_URL}}`. There is
no local server, no config file, and no environment variable to set.

**Sign-in (the default).** The first time a tool is used, the MCP client opens a
browser page in the ShapeRouter web app. The user signs in (if they are not
already) and approves the connection. From then on the tools act as that user,
with the same reach as the dashboard. The client stores and refreshes the session
itself; `get_current_user` reports `auth_method: "firebase"`.

**API key (headless).** A client that cannot open a browser (CI, a cron job, an
unattended agent) connects to `{{MCP_URL}}` with an `X-API-Key` header instead.
The key is passed straight to the API routes:

| Key in `X-API-Key` | Acts as | Reach |
|---|---|---|
| Entity API key `shrouteent_...` | one workspace | That entity's provider keys, projects, endpoints, storage, analytics. No user, member, invitation, or rate-limit tools; cannot manage API keys |
| Personal API key `shroute_...` | its owner | Everything the user can do, except creating or revealing personal API keys |

Prefer an entity key for automation: it keeps working when the person who
created it leaves the workspace.

**Invoking endpoints is separate.** `invoke_endpoint` and
`preview_endpoint_prompt` authenticate with the *project* API key, passed as
their `apiKey` argument. Fetch it with `get_project_api_key`.

## The credentials

| Credential | Prefix | Proves | Sent as | Expires |
|---|---|---|---|---|
| Signed-in session | — | *You* are the caller | handled by the MCP client (over REST: `Authorization: Bearer <firebase-id-token>`) | refreshed automatically |
| Personal API key | `shroute_` | *You* are the caller | `X-API-Key: shroute_...` | never (until revoked) |
| Entity API key | `shrouteent_` | The caller is *this workspace* | `X-API-Key: shrouteent_...` | never (until revoked) |
| Project API key | `sk_live_` | The caller may invoke *this project's* endpoints | `Authorization: Bearer sk_live_...` | never (until rotated) |

A signed-in session and a personal key are interchangeable on the admin routes,
with one exception below. The project key is unrelated: it authorizes calls to
published AI endpoints and grants no access to configuration.

## Creating an entity API key (for CI and scripts)

While signed in:

```
create_entity_api_key({ entitySlug: "acme", key_name: "CI deploy" })
```

The response is the only place the plaintext appears: the server stores a hash,
so a lost key is rotated, never recovered. Tell the user to put it in their
secret store; do not repeat it in summaries or write it to a file.

The headless client then connects with it:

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

or calls the REST API directly:

```bash
curl {{API_URL}}/api/v1/entities/acme/projects -H "X-API-Key: shrouteent_..."
```

Creating, renaming, and revoking entity keys need a human identity (a signed-in
session or a personal key) with Manager or Owner role. An entity key cannot
manage keys: `403`, by design, so a leaked key cannot mint more of itself.

## Personal API keys

A personal key acts as the user across every entity they belong to. Create one
with `create_api_key({ key_name })` while signed in, or in the dashboard under
**Settings → Personal API Keys**. Name keys by where they run (`CI pipeline`,
`staging cron`), not what they do: when one leaks, the name tells you which
machine to clean up.

Unlike entity keys, ShapeRouter stores an encrypted copy, so `reveal_api_key`
shows a personal key again. Creating and revealing require a signed-in session:
a connection authenticated by API key gets `403`, so a leaked key cannot mint
further credentials or read its siblings.

```bash
curl {{API_URL}}/api/v1/users/me -H "X-API-Key: shroute_..."
```

The `/users/:userId/*` routes require the caller's own Firebase UID. The tools
fill it in automatically when `userId` is omitted.

## Managing keys

| Operation | Personal key | Entity key |
|---|---|---|
| List (metadata only) | `list_api_keys` | `list_entity_api_keys` |
| Inspect | `get_api_key` | — |
| Reveal | `reveal_api_key` (signed-in only) | not possible; rotate instead |
| Create | `create_api_key` (signed-in only) | `create_entity_api_key` |
| Pause (reversible) | `update_api_key({ is_active: false })` | `update_entity_api_key({ is_active: false })` |
| Rename | `update_api_key({ key_name })` | `update_entity_api_key({ key_name })` |
| Revoke (permanent) | `delete_api_key` | `revoke_entity_api_key` |

Confirm with the user before revoking. `last_used_at` / `lastUsedAt` tells you
which keys are dead weight; it is written at most once every five minutes.

Revocation and deactivation take effect within 60 seconds: the API caches key
lookups for that long.

## Troubleshooting

| Symptom | Cause |
|---|---|
| The client keeps asking to sign in, or every tool returns `401` | The session was revoked or never approved. Reconnect the MCP server and approve the browser page |
| `401 Invalid or inactive API key` | Key deleted, deactivated, or from a different deployment |
| `401` from `invoke_endpoint` | `apiKey` missing or not this project's key. Use `get_project_api_key` |
| `403 ... cannot create or reveal API keys` | The connection uses an API key; sign in instead |
| `403 Entity API keys cannot manage API keys` | Use a signed-in session or a personal key |
| `403` on user, member, invitation, or rate-limit tools | The connection uses an entity key, which is limited to its own entity |
| `403 You can only manage your own API keys` | The `userId` passed is not the caller. Omit it |

## If a key leaks

1. Revoke it on the server: `delete_api_key` (personal), `revoke_entity_api_key`
   (entity), or `refresh_project_api_key` (project). This is the step that matters.
2. Create a replacement and update whatever used the old one.
3. Check `list_api_keys` / `list_entity_api_keys` for anything you do not
   recognize, and `get_analytics` for usage you cannot account for.
