/**
 * The MCP server must cover the API, route for route.
 *
 * This is what enforces "when the API changes, the MCP server changes with
 * it": a route added without a tool, or a tool left pointing at a route that
 * was renamed or removed, fails here. Fix it by updating the tool (in
 * `src/mcp/tools/` for ShapeRouter-only routes, in
 * `@sudobility/shapeshyft_service`'s `src/mcp/tools/` for shared ones), not by
 * growing `ignore`.
 */

import { describe, expect, it } from "vitest";
import { createApiServer } from "@sudobility/shapeshyft_service";
import {
  assertRouteCoverage,
  checkRouteCoverage,
  listAppRoutes,
} from "@sudobility/mcp_service/testing";
import { mcp, mcpTools } from "../../src/mcp";
import { routes } from "../../src/service";

/** The app as `src/index.ts` assembles it, without a database or a listener. */
function buildApp() {
  const server = createApiServer({
    name: "ShapeRouter API",
    routes,
    db: { execute: async () => [] },
    initDatabase: async () => undefined,
    port: 0,
  });
  server.app.route("/", mcp.router);
  return server.app;
}

describe("MCP route coverage", () => {
  it("has a tool for every route, and no tool for a route that is gone", () => {
    const app = buildApp();
    // Guard against a vacuous pass if route listing ever stops working.
    expect(listAppRoutes(app).length).toBeGreaterThan(60);
    assertRouteCoverage(app, mcpTools, { ignore: [] });
    expect(checkRouteCoverage(app, mcpTools)).toEqual({
      missing: [],
      stale: [],
    });
  });

  it("gives every tool a description", () => {
    for (const tool of mcpTools.list()) {
      expect(tool.description.length, tool.name).toBeGreaterThan(20);
    }
  });

  it("mounts the MCP endpoints", () => {
    const paths = new Set(listAppRoutes(buildApp()));
    for (const route of [
      "POST /mcp",
      "GET /mcp/info",
      "GET /mcp/plugin.zip",
      "GET /.well-known/oauth-authorization-server",
      "POST /oauth/token",
    ]) {
      expect(paths.has(route), route).toBe(true);
    }
  });
});
