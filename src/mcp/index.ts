/**
 * @fileoverview ShapeRouter's MCP server
 * @description Served by this API at `/mcp` (@sudobility/mcp_service). Every
 * tool wraps one route and calls it in-process with the caller's credential,
 * so the MCP surface is the REST API, nothing more.
 *
 * Tools for the routes shared with ShapeShyft come from
 * @sudobility/shapeshyft_service; the ones for ShapeRouter-only routes are in
 * `./tools`. KEEP THEM IN SYNC WITH THE ROUTES: `tests/unit/mcp-coverage.test.ts`
 * fails when a route has no tool or a tool names a route that is gone.
 *
 * Two ways in:
 *  - OAuth: the client sends the user to the web app to approve, and then acts
 *    as that user (the same reach as a Firebase ID token).
 *  - An API key the REST API already accepts (`X-API-Key`, or a key as the
 *    bearer token) is passed straight through, for headless use.
 */

import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import {
  createMcpService,
  createPgOAuthStore,
  createToolRegistry,
  drizzleRunner,
  type AppFetch,
} from "@sudobility/mcp_service";
import { createServiceMcpTools } from "@sudobility/shapeshyft_service";
import pkg from "../../package.json" with { type: "json" };
import { firebaseAuth } from "../auth";
import { db } from "../db";
import { MCP_OAUTH_SCHEMA } from "../db/mcp-oauth";
import { env } from "../lib/env-helper";
import { registerPrompts } from "./prompts";
import { registerResources } from "./resources";
import { endpointBindingInput, localTools } from "./tools";

/** Must match the prefixes in `src/service.ts`. */
export const KEY_PREFIXES = {
  user: "shroute_",
  entity: "shrouteent",
  project: "sk_live_",
} as const;

export const mcpTools = createToolRegistry("ShapeRouter API")
  .addAll(
    createServiceMcpTools({
      productName: "ShapeRouter",
      keyPrefixes: KEY_PREFIXES,
      // ShapeRouter binds an endpoint to a stored provider key (llm_key_id).
      endpointBindingInput,
    })
  )
  .addAll(localTools);

let appFetch: AppFetch | undefined;

/** Called once by `index.ts` with the root app's fetch. */
export function setMcpAppFetch(fetch: AppFetch): void {
  appFetch = fetch;
}

const API_KEY_BEARER = new RegExp(
  `^Bearer (${KEY_PREFIXES.user}|${KEY_PREFIXES.entity}_|sk_)`
);

export const mcp = createMcpService({
  name: "shaperouter",
  title: "ShapeRouter",
  version: pkg.version,
  description:
    "ShapeRouter turns an LLM prompt plus an output JSON Schema into a REST endpoint that returns schema-conformant JSON. These tools manage workspaces, provider keys, projects and endpoints, invoke endpoints, and read usage.",
  instructions:
    "Start with list_entities to find the workspace (entity slug) to work in. " +
    "Hierarchy: entity -> provider keys and projects -> endpoints. Invoking an endpoint needs that " +
    "project's API key (get_project_api_key). Read the shaperouter://api/overview resource, or call " +
    "describe_shaperouter_api, before building anything non-trivial.",
  fetch: () => {
    if (!appFetch) throw new Error("MCP: app fetch not set");
    return appFetch;
  },
  tools: mcpTools,
  extend: server => {
    registerResources(server);
    registerPrompts(server);
  },
  publicUrl: env.get("API_URL"),
  auth: {
    oauth: {
      store: createPgOAuthStore({
        run: drizzleRunner(db, sql),
        schema: MCP_OAUTH_SCHEMA,
      }),
      // The original verifier: approving a connection takes a real login.
      verifyIdToken: token => firebaseAuth.verifyIdToken(token),
      consentUrl: `${(env.get("APP_URL") ?? "https://shaperouter.com").replace(/\/+$/, "")}/oauth/authorize`,
    },
    passthrough: header =>
      !!header("x-api-key") ||
      API_KEY_BEARER.test(header("authorization") ?? ""),
  },
  plugin: {
    description:
      "ShapeRouter structured-output LLM endpoints: build, invoke, debug, and audit them from Claude.",
    author: { name: "Sudobility", email: "support@sudobility.com" },
    homepage: "https://shaperouter.com",
    license: "BUSL-1.1",
    skillsDir: resolve(process.cwd(), "skills"),
  },
});
