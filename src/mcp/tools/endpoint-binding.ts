/**
 * @fileoverview MCP inputs for ShapeRouter's endpoint binding field.
 *
 * `create_endpoint` / `update_endpoint` come from @sudobility/shapeshyft_service,
 * which does not know how a product binds an endpoint to a provider credential.
 * This mirrors `src/schemas/endpoint-binding.ts` (ShapeRouter: `llm_key_id`) for
 * the tool inputs; pass it as `endpointBindingInput` to `createServiceMcpTools`.
 *
 * KEEP IN SYNC with `src/schemas/endpoint-binding.ts`.
 */

import { z } from "zod";

export const endpointBindingInput = {
  create: {
    llm_key_id: z
      .string()
      .uuid()
      .describe(
        "UUID of the LLM provider key the endpoint calls through (from list_llm_keys)"
      ),
  },
  update: {
    llm_key_id: z
      .string()
      .uuid()
      .optional()
      .describe(
        "UUID of a different LLM provider key to call through (from list_llm_keys)"
      ),
  },
};
