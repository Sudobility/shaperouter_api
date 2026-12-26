/**
 * @fileoverview ShapeRouter's instance of @sudobility/shapeshyft_service
 * @description Everything product-specific is decided here: key prefixes,
 * where provider credentials come from (per-entity LLM keys), and the routes
 * only ShapeRouter has.
 */

import type { Hono } from "hono";
import {
  createInvitationEmailSender,
  createShapeshyftService,
} from "@sudobility/shapeshyft_service";
import { firebaseAuth } from "./auth";
import { mcp } from "./mcp";
import { db } from "./db";
import { serviceTables } from "./db/schema";
import { encryption } from "./lib/encryption";
import { env } from "./lib/env-helper";
import { readPeerAddress } from "./lib/peer-address";
import { createLlmKeyCredentialResolver } from "./credentials/llm-key-resolver";
import { endpointBinding } from "./schemas/endpoint-binding";
import { createKeysRouter } from "./routes/keys";
import providerSyncRouter from "./routes/provider-sync";

export const service = createShapeshyftService({
  db: db as any, // drizzle instances can differ under bun link
  tables: serviceTables,
  keyPrefixes: { user: "shroute_", entity: "shrouteent" },
  encryption,
  auth: {
    ...firebaseAuth,
    // Routes also accept the MCP server's access tokens, resolved to the user
    // who approved the connection. MCP tools reach the routes with one.
    verifyIdToken: mcp.wrapVerifyIdToken(firebaseAuth.verifyIdToken),
  },
  email: createInvitationEmailSender({
    productName: "ShapeRouter",
    resendApiKey: env.get("RESEND_API_KEY"),
    senderEmail: env.get("RESEND_SENDER_EMAIL"),
    senderName: env.get("RESEND_SENDER_NAME"),
    appUrl: env.get("APP_URL"),
  }),
  credentials: createLlmKeyCredentialResolver({
    db,
    encryption,
    lmStudioTimeoutMs: env.getNumber("LM_STUDIO_TIMEOUT_MS"),
  }),
  getPeerAddress: readPeerAddress,
  endpointBinding,
  revenueCatApiKey: env.get("REVENUECAT_API_KEY"),
});

/**
 * ShapeRouter-only admin routes. Mounted before the shared admin routes so the
 * literal "self" is matched here rather than taken as an entity slug.
 */
export function mountShaperouterRoutes(admin: Hono): void {
  admin.route("/entities/self/providers", providerSyncRouter);
  admin.route("/entities/:entitySlug/keys", createKeysRouter(service.ctx));
}

export const routes = service.buildRoutes({
  mountAdmin: mountShaperouterRoutes,
});
