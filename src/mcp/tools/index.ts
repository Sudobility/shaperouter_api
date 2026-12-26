/**
 * @fileoverview Tools for the routes only ShapeRouter has
 * @description The routes shared with ShapeShyft get their tools from
 * `createServiceMcpTools` in @sudobility/shapeshyft_service. These cover
 * `src/routes/*` here, plus the documentation tool.
 */

import type { ToolSpec } from "@sudobility/mcp_service";
import { docsTools } from "./docs";
import { keyTools } from "./keys";
import { providerSyncTools } from "./provider-sync";

export { endpointBindingInput } from "./endpoint-binding";

export const localTools: ToolSpec[] = [
  ...docsTools,
  ...keyTools,
  ...providerSyncTools,
];
