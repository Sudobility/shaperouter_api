/**
 * @fileoverview Self-hosted provider address tools (`src/routes/provider-sync.ts`).
 *
 * For an `lm_studio` provider on a connection with a dynamic IP. Both routes
 * require an entity API key: the entity comes from the key and the address
 * from the connection, so they take no input.
 *
 * Called through MCP the route runs in-process: it sees the forwarding headers
 * of the MCP request, but the TCP peer only if the runtime can report one for
 * an in-process request. `get_provider_client_ip` shows what it resolved.
 *
 * KEEP IN SYNC with the routes.
 */

import type { ToolSpec } from "@sudobility/mcp_service";

const entityKeyOnly =
  "REQUIRES AN ENTITY API KEY: only works when this MCP client connected with " +
  "`X-API-Key: shrouteent_...`; a signed-in user or personal key gets 403. The entity is the " +
  "one the key belongs to.";

export const providerSyncTools: ToolSpec[] = [
  {
    name: "get_provider_client_ip",
    description:
      "Report what the API sees as the caller's network address " +
      "(GET /api/v1/entities/self/providers/client-ip), without changing anything: peer_raw, " +
      "peer, peer_is_public, resolved_ip, and the forwarding headers it received. Use it to " +
      "check which address sync_provider_ip would write. " +
      entityKeyOnly,
    route: "GET /api/v1/entities/self/providers/client-ip",
  },
  {
    name: "sync_provider_ip",
    description:
      "Point the entity's self-hosted `lm_studio` provider URLs at the address the caller is " +
      "currently connecting from (POST /api/v1/entities/self/providers/sync-ip). Meant for a " +
      "model server on a dynamic IP, run from that machine. Returns { client_ip, updated, " +
      "unchanged, skipped }. 400 when the caller's address cannot be determined. " +
      entityKeyOnly,
    route: "POST /api/v1/entities/self/providers/sync-ip",
    annotations: { idempotentHint: true },
  },
];
