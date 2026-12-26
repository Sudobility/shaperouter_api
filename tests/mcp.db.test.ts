/**
 * The MCP server end to end, against a real (local) database: an MCP client
 * signs a user in through OAuth, then drives the API through tools.
 *
 * Unlike the other DB suites, this one uses the app's real auth middleware,
 * because the point is that a route called by a tool authenticates the MCP
 * access token as the user who approved it. Only Firebase itself is replaced:
 * `id:<uid>` stands for a valid ID token.
 */

import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { testUser, createMockDecodedToken } from "./utils";
import { cleanupTestUser, createTestUserWithEntity } from "./utils/test-db";

vi.mock("../src/auth", () => ({
  firebaseAuth: {
    verifyIdToken: async (token: string) => {
      if (token !== `id:${testUser.uid}`) throw new Error("invalid token");
      return createMockDecodedToken(testUser);
    },
    isSiteAdmin: () => false,
    isAnonymousUser: (decoded: { firebase?: { sign_in_provider?: string } }) =>
      decoded.firebase?.sign_in_provider === "anonymous",
    getUserInfo: async () => null,
  },
}));

const BASE = "http://localhost:3000";
const REDIRECT = "http://localhost:49152/callback";
const VERIFIER = "e2e-verifier-".padEnd(64, "x");
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

type Fetch = (request: Request) => Response | Promise<Response>;
let appFetch: Fetch;
let entitySlug: string;

const call = (path: string, init?: RequestInit) =>
  appFetch(new Request(BASE + path, init));

const form = (fields: Record<string, string>): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields).toString(),
});

/** What an MCP client and the web app's approval page do, in order. */
async function signIn() {
  const registered = await call("/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "E2E Client",
      redirect_uris: ["http://localhost/callback"],
    }),
  });
  expect(registered.status).toBe(201);
  const clientId = (await registered.json()).client_id as string;

  const authorize = await call(
    `/oauth/authorize?response_type=code&client_id=${clientId}&state=s` +
      `&redirect_uri=${encodeURIComponent(REDIRECT)}` +
      `&code_challenge=${CHALLENGE}&code_challenge_method=S256`
  );
  expect(authorize.status).toBe(302);
  const consent = new URL(authorize.headers.get("location")!);
  expect(consent.pathname).toBe("/oauth/authorize");
  const requestId = consent.searchParams.get("request_id")!;

  const approved = await call(`/oauth/requests/${requestId}/approve`, {
    method: "POST",
    headers: { authorization: `Bearer id:${testUser.uid}` },
  });
  expect(approved.status).toBe(200);
  const code = new URL(
    (await approved.json()).data.redirect_to
  ).searchParams.get("code")!;

  const exchanged = await call(
    "/oauth/token",
    form({
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      client_id: clientId,
      redirect_uri: REDIRECT,
    })
  );
  expect(exchanged.status).toBe(200);
  const tokens = await exchanged.json();
  return {
    clientId,
    accessToken: tokens.access_token as string,
    refreshToken: tokens.refresh_token as string,
  };
}

async function connect(headers: Record<string, string>) {
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
    requestInit: { headers },
    fetch: (input, init) => appFetch(new Request(input as any, init)),
  });
  const client = new Client({ name: "e2e", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

const text = (result: any): string => result.content[0].text;
const data = (result: any) => {
  expect(result.isError, text(result)).toBeFalsy();
  return JSON.parse(text(result));
};

describe("MCP server (end to end)", () => {
  beforeAll(async () => {
    const { initDatabase, db } = await import("../src/db");
    await initDatabase();
    await cleanupTestUser(testUser.uid);
    const { entity } = await createTestUserWithEntity(testUser);
    entitySlug = entity.entity_slug;

    const { createApiServer } = await import("@sudobility/shapeshyft_service");
    const { routes } = await import("../src/service");
    const { mcp, setMcpAppFetch } = await import("../src/mcp");
    const server = createApiServer({
      name: "ShapeRouter API",
      routes,
      db: db as any,
      initDatabase: async () => undefined,
      port: 0,
    });
    server.app.route("/", mcp.router);
    appFetch = request => server.app.fetch(request);
    setMcpAppFetch(appFetch);
  });

  afterAll(async () => {
    await cleanupTestUser(testUser.uid);
  });

  it("refuses an unauthenticated client and points it at sign-in", async () => {
    const res = await call("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain(
      "/.well-known/oauth-protected-resource/mcp"
    );
    const meta = await (
      await call("/.well-known/oauth-authorization-server")
    ).json();
    expect(meta.authorization_endpoint).toMatch(/\/oauth\/authorize$/);
  });

  it("signs in through OAuth and works in the user's workspace", async () => {
    const { accessToken } = await signIn();
    const client = await connect({ authorization: `Bearer ${accessToken}` });

    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(60);

    // The route sees the user who approved, through the real auth middleware.
    const entities = data(
      await client.callTool({ name: "list_entities", arguments: {} })
    );
    expect(JSON.stringify(entities)).toContain(entitySlug);

    const created = data(
      await client.callTool({
        name: "create_project",
        arguments: {
          entitySlug,
          project_name: "mcp-e2e",
          display_name: "MCP E2E",
        },
      })
    );
    expect(created.project_name).toBe("mcp-e2e");

    const listed = data(
      await client.callTool({
        name: "list_projects",
        arguments: { entitySlug },
      })
    );
    expect(listed.map((p: any) => p.project_name)).toContain("mcp-e2e");

    // Bad input is stopped by the tool's own schema, before any route runs.
    const invalid = await client.callTool({
      name: "create_project",
      arguments: { entitySlug, project_name: "Not A Slug", display_name: "x" },
    });
    expect(invalid.isError).toBe(true);
    expect(text(invalid)).toMatch(/project_name/);

    // A route's refusal comes back with its status and message.
    const duplicate = await client.callTool({
      name: "create_project",
      arguments: { entitySlug, project_name: "mcp-e2e", display_name: "Again" },
    });
    expect(duplicate.isError).toBe(true);
    expect(text(duplicate)).toMatch(/ShapeRouter API error \(HTTP 4\d\d\)/);

    // Another workspace is as closed to the tool as it is to the REST API.
    const foreign = await client.callTool({
      name: "list_projects",
      arguments: { entitySlug: "nonexist" },
    });
    expect(foreign.isError).toBe(true);

    data(
      await client.callTool({
        name: "delete_project",
        arguments: { entitySlug, projectId: created.uuid },
      })
    );
    await client.close();
  });

  it("lets the REST API accept the MCP access token as the same user", async () => {
    const { accessToken } = await signIn();
    const res = await call("/api/v1/entities", {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).toContain(entitySlug);
  });

  it("stops working when the grant is revoked", async () => {
    const { accessToken, refreshToken, clientId } = await signIn();
    const revoked = await call("/oauth/revoke", form({ token: refreshToken }));
    expect(revoked.status).toBe(200);

    // The verifier caches a live token briefly; revocation clears that entry.
    const res = await call("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${accessToken}`,
      },
      body: "{}",
    });
    expect(res.status).toBe(401);

    const refreshed = await call(
      "/oauth/token",
      form({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
      })
    );
    expect(refreshed.status).toBe(400);
  });

  it("will not approve a connection with an MCP token", async () => {
    const { accessToken } = await signIn();
    const registered = await call("/oauth/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: ["http://localhost/callback"] }),
    });
    const clientId = (await registered.json()).client_id;
    const authorize = await call(
      `/oauth/authorize?response_type=code&client_id=${clientId}` +
        `&redirect_uri=${encodeURIComponent(REDIRECT)}` +
        `&code_challenge=${CHALLENGE}&code_challenge_method=S256`
    );
    const requestId = new URL(
      authorize.headers.get("location")!
    ).searchParams.get("request_id")!;
    const attempt = await call(`/oauth/requests/${requestId}/approve`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}` },
    });
    expect(attempt.status).toBe(401);
  });

  it("serves the plugin with the skills and this server's URL", async () => {
    const info = (await (await call("/mcp/info")).json()).data;
    expect(info.auth).toBe("oauth");
    expect(info.mcp_url).toMatch(/\/mcp$/);
    expect(info.skills.map((s: any) => s.name)).toEqual(
      expect.arrayContaining(["shaperouter-endpoint", "shaperouter-providers"])
    );
    const zip = await call("/mcp/plugin.zip");
    expect(zip.status).toBe(200);
    const bytes = Buffer.from(await zip.arrayBuffer());
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    // Stored file names are plain bytes in the archive.
    for (const name of [
      "shaperouter/.claude-plugin/plugin.json",
      "shaperouter/.mcp.json",
      "shaperouter/skills/shaperouter-endpoint/SKILL.md",
    ]) {
      expect(bytes.includes(name), name).toBe(true);
    }
  });
});
