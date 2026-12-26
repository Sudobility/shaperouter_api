/**
 * @fileoverview This process's Firebase auth
 * @description Created once and shared by the two things that verify ID
 * tokens: the route middleware (through `service.ts`, which also lets it
 * accept MCP access tokens) and the MCP approval endpoint (through
 * `mcp/index.ts`, which must see the original verifier).
 */

import { createFirebaseAuth } from "@sudobility/shapeshyft_service";
import { env } from "./lib/env-helper";

const isTestMode =
  env.get("NODE_ENV") === "test" || env.get("BUN_ENV") === "test";

export const firebaseAuth = createFirebaseAuth({
  enabled: !isTestMode,
  projectId: env.get("FIREBASE_PROJECT_ID"),
  clientEmail: env.get("FIREBASE_CLIENT_EMAIL"),
  privateKey: env.get("FIREBASE_PRIVATE_KEY"),
  siteAdminEmails: env.get("SITEADMIN_EMAILS"),
});
