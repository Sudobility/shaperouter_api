/**
 * @fileoverview DDL for the MCP server's OAuth tables
 * @description Three tables from @sudobility/mcp_service (registered clients,
 * authorization requests, issued tokens) in the shaperouter schema. Runs after
 * initServiceTables on every boot. Idempotent.
 */

import type { Sql } from "postgres";
import { createPgOAuthStore, postgresJsRunner } from "@sudobility/mcp_service";

export const MCP_OAUTH_SCHEMA = "shaperouter";

export async function initMcpOAuth(client: Sql): Promise<void> {
  await createPgOAuthStore({
    run: postgresJsRunner(client),
    schema: MCP_OAUTH_SCHEMA,
  }).init();
}
