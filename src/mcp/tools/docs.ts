/**
 * @fileoverview Documentation tool.
 *
 * MCP resources are the idiomatic home for reference material, but not every
 * client surfaces them to the model. This tool exposes the same documents so
 * the API description is always reachable. It calls no route.
 */

import { z } from "zod";
import type { ToolSpec } from "@sudobility/mcp_service";
import { DOC_SECTIONS, type DocSection } from "../resources";

export const docsTools: ToolSpec[] = [
  {
    name: "describe_shaperouter_api",
    description:
      "Read the ShapeRouter API documentation. Sections: 'overview' (architecture, connecting and " +
      "auth, invocation lifecycle, limits), 'routes' (every endpoint with method/auth/params and " +
      "the tool that wraps it), 'data-model' (object shapes, rate limit tiers, tables), " +
      "'examples' (end-to-end setup, curl/TypeScript/Python, schema patterns, multimodal), " +
      "'errors' (status codes and troubleshooting), 'providers' (model selection, capabilities, " +
      "pricing). Makes no API call: read this before configuring or debugging.",
    input: {
      section: z
        .enum([
          "overview",
          "routes",
          "data-model",
          "examples",
          "errors",
          "providers",
        ])
        .optional()
        .describe("Which document to read. Omit for the overview."),
    },
    run: async args => DOC_SECTIONS[(args.section ?? "overview") as DocSection],
  },
];
