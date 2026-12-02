/**
 * Live tool catalog for the tool-selection eval (`@sbissoli/mcp-evals`).
 *
 * Built from `toolRegistry` — the registry `registerAll` projects onto the wire, holding the
 * canonical advertised JSON Schemas — by the package's `catalogFromToolList` (mcp-evals 0.4.0).
 * Until 2026-12-02 this file ran `registerAll` on a capturing fake, stripped the SDK's
 * `StandardSchemaWithJSON` shapes the zod extractor can't digest and re-attached the registry's
 * schemas by hand; the package now reads JSON Schema directly.
 *
 * The per-tool area comes from the cluster map below, so the per-area accuracy report reflects
 * the terminology clusters instead of one monolithic "medical" area. The package REQUIRES the
 * map to be a partition of the tools (a tool without area, or an area for a tool that no longer
 * exists, throws at import), so no test of our own is needed for it.
 */

import { catalogFromToolList, type Catalog } from '@sbissoli/mcp-evals';
import '../register.js';
import { toolRegistry } from '../server-core.js';

/**
 * Primary area per tool — a PARTITION of the 37 tools by
 * terminology cluster (map of the `src/tools/` files). The per-cluster
 * top-1 of the paid run is the empirical criterion for the mcp-builder
 * premise "prefix by terminology" (renaming is breaking — only with
 * evidence of systematic cross-cluster confusion, never by reflex).
 */
export const AREA_BY_TOOL: Record<string, string> = {
  icd11_search: 'icd11',
  icd11_lookup: 'icd11',
  icd11_hierarchy: 'icd11',
  icd11_chapters: 'icd11',
  icd11_postcoordination: 'icd11',
  icf_search: 'icf',
  icf_lookup: 'icf',
  cid10_search: 'cid10',
  cid10_lookup: 'cid10',
  cid10_chapters: 'cid10',
  cid10_chapter: 'cid10',
  loinc_search: 'loinc',
  loinc_details: 'loinc',
  loinc_answers: 'loinc',
  loinc_panels: 'loinc',
  rxnorm_search: 'rxnorm',
  rxnorm_concept: 'rxnorm',
  rxnorm_ingredients: 'rxnorm',
  rxnorm_classes: 'rxnorm',
  rxnorm_ndc: 'rxnorm',
  atc_classify: 'atc',
  atc_lookup: 'atc',
  atc_members: 'atc',
  mesh_search: 'mesh',
  mesh_descriptor: 'mesh',
  mesh_tree: 'mesh',
  mesh_qualifiers: 'mesh',
  map_icd10_to_icd11: 'crosswalk',
  validate_codes: 'crosswalk',
  harmonize_terms: 'crosswalk',
  match_value_set: 'crosswalk',
  compose_functioning: 'crosswalk',
  find_equivalent: 'crosswalk',
  terminology_versions: 'versioning',
  terminology_diff: 'versioning',
  // ChatGPT Deep Research contract — the only unprefixed names (fixed by OpenAI).
  search: 'deep-research',
  fetch: 'deep-research',
};

export const CATALOG: Catalog = catalogFromToolList(toolRegistry.getTools(), { areaByTool: AREA_BY_TOOL });
