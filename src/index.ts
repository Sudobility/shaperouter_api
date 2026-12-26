/**
 * @fileoverview ShapeRouter API entry point
 * @description The server itself -- middleware, health checks, Bun options --
 * comes from @sudobility/shapeshyft_service; this names the product and hands
 * it ShapeRouter's routes and database, then mounts the MCP server on it.
 */

import { createApiServer } from "@sudobility/shapeshyft_service";
import { db, initDatabase } from "./db";
import { routes } from "./service";
import { env } from "./lib/env-helper";
import { mcp, setMcpAppFetch } from "./mcp";

const server = createApiServer({
  name: "ShapeRouter API",
  routes,
  db,
  initDatabase,
  port: env.getNumber("PORT") ?? 3000,
});

// The MCP server: /mcp, its OAuth endpoints, and the plugin download. Tools
// call back into this same app.
server.app.route("/", mcp.router);
setMcpAppFetch((request, bun) => server.app.fetch(request, bun));

void server.start();

export default server.bunServer;

// Export app for testing
export const app = server.app;
