/**
 * @fileoverview LLM provider key tools (`src/routes/keys.ts`).
 *
 * These are the keys ShapeRouter uses to call OpenAI/Anthropic/etc. on the
 * entity's behalf. They are encrypted at rest and are NEVER returned by the
 * API: responses expose `has_api_key: boolean` instead. Endpoints reference a
 * key by its `uuid` via `llm_key_id`.
 *
 * Do not confuse these with the *project* API key (sk_live_...) that callers
 * use to invoke endpoints, or with the entity's own API keys (shrouteent_...).
 *
 * KEEP IN SYNC with the routes and `src/schemas/keys.ts`.
 */

import { z } from "zod";
import type { ToolSpec } from "@sudobility/mcp_service";
import { llmProviderSchema } from "@sudobility/shapeshyft_service";

const KEYS = "/api/v1/entities/:entitySlug/keys";

const entitySlugArg = z
  .string()
  .min(1)
  .max(12)
  .describe("Entity slug that owns the key (from list_entities)");

const keyIdArg = z
  .string()
  .uuid()
  .describe("LLM key UUID (from list_llm_keys)");

export const providerArg = llmProviderSchema.describe(
  "Provider this key authenticates against (ids from list_providers; " +
    "lm_studio covers any OpenAI-compatible self-hosted server)"
);

export const keyTools: ToolSpec[] = [
  {
    name: "list_llm_keys",
    description:
      "List the LLM provider keys configured for an entity (GET /api/v1/entities/:entitySlug/keys). " +
      "Secrets are never returned: each item has uuid, key_name, provider, has_api_key, " +
      "endpoint_url, is_active. Use the `uuid` as `llm_key_id` when creating an endpoint.",
    route: `GET ${KEYS}`,
    input: { entitySlug: entitySlugArg },
  },
  {
    name: "get_llm_key",
    description:
      "Get one LLM provider key by UUID (GET /api/v1/entities/:entitySlug/keys/:keyId). " +
      "The secret itself is never returned.",
    route: `GET ${KEYS}/:keyId`,
    input: { entitySlug: entitySlugArg, keyId: keyIdArg },
  },
  {
    name: "create_llm_key",
    description:
      "Store a provider API key for an entity (POST /api/v1/entities/:entitySlug/keys). The value " +
      "is encrypted at rest and can never be read back. `api_key` is required for every provider " +
      "except `lm_studio` (any OpenAI-compatible self-hosted server), which requires " +
      "`endpoint_url` instead and takes `api_key` only if that server wants one. Returns the " +
      "stored key without its secret. Requires manager or owner role.\n\n" +
      'Example: create_llm_key({ entitySlug: "acme", key_name: "Prod OpenAI", provider: "openai", ' +
      'api_key: "sk-..." })',
    route: `POST ${KEYS}`,
    input: {
      entitySlug: entitySlugArg,
      key_name: z
        .string()
        .min(1)
        .max(255)
        .describe("Label for the key, e.g. 'Prod OpenAI'"),
      provider: providerArg,
      api_key: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Provider secret. Required unless the provider is lm_studio."
        ),
      endpoint_url: z
        .string()
        .url()
        .optional()
        .describe("Base URL of the self-hosted server; required for lm_studio"),
    },
  },
  {
    name: "update_llm_key",
    description:
      "Update an LLM provider key (PUT /api/v1/entities/:entitySlug/keys/:keyId). Rotate the " +
      "secret by passing a new `api_key`, rename it, change the endpoint URL, or toggle " +
      "`is_active`. Only the fields you pass are changed. The provider itself cannot be " +
      "changed; create a new key instead. Requires manager or owner role.",
    route: `PUT ${KEYS}/:keyId`,
    input: {
      entitySlug: entitySlugArg,
      keyId: keyIdArg,
      key_name: z.string().min(1).max(255).optional().describe("New label"),
      api_key: z
        .string()
        .min(1)
        .optional()
        .describe("New secret value (rotation)"),
      endpoint_url: z
        .string()
        .url()
        .optional()
        .describe("New base URL of the self-hosted server"),
      is_active: z
        .boolean()
        .optional()
        .describe("false disables the key without deleting it"),
    },
  },
  {
    name: "delete_llm_key",
    description:
      "Delete an LLM provider key (DELETE /api/v1/entities/:entitySlug/keys/:keyId). " +
      "Irreversible. Endpoints still referencing it will start failing, so re-point them " +
      "first. Requires manager or owner role.",
    route: `DELETE ${KEYS}/:keyId`,
    input: { entitySlug: entitySlugArg, keyId: keyIdArg },
  },
];
