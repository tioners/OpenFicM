/** Configure upstream model metadata for the deliberately MCP-only mobile product.
 * This changes tool exposure, not model IDs, credentials, HTTP headers or response format.
 */
export function buildCodexMobileCatalog(source) {
  if (!source || !Array.isArray(source.models) || source.models.length === 0 || source.models.length > 500) throw new Error('Invalid official Codex model catalog');
  const catalog = structuredClone(source);
  const seen = new Set();
  for (const model of catalog.models) {
    if (!model || typeof model.slug !== 'string' || !model.slug.trim() || seen.has(model.slug)) throw new Error('Invalid or duplicate Codex model slug');
    seen.add(model.slug);
    model.tool_mode = 'direct';
    model.supports_search_tool = false;
    model.apply_patch_tool_type = null;
    model.multi_agent_version = null;
    model.multi_agent_tools_in_code_mode = false;
  }
  return catalog;
}
