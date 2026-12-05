/**
 * Provenance block (portfolio contract) — English/UTC adapter over
 * `@sbissoli/mcp-provenance`. The canonical model, the `concise`/`detailed`
 * projections, serialization determinism, timezone handling and the footer
 * wording live in the package; this module binds them to this server:
 *
 *  - one `ProvenanceContext` for the whole server (namespace
 *    `com.sidneybissoli.medical`, English footer, UTC, `concise` mode —
 *    the product is English-facing);
 *  - the source registry (`MEDICAL_SOURCES`) — one preset per upstream the
 *    37 tools consume, with `license`/`citation` taken from the verbatim
 *    terms verification of the fase medical (medical/docs/01, 2026-08-08);
 *  - `medicalProvenance(...)`, the per-call builder every tool uses. It
 *    pulls the REAL extraction instant (`retrieved_at`) and
 *    `served_from_cache` from the cache layer via the ambient fetch-meta
 *    collector (`src/utils/fetch-meta.ts`): cache hits keep the original
 *    fetch instant — the legally relevant extraction date. Bundled
 *    datasets (CID-10, transition tables) have no fetch: `retrieved_at`
 *    is the in-memory query instant and the authority lives in
 *    `data_vintage` (V2008 / 2025-01). It also passes `retrieval`
 *    (trips, attempts and anomalies of THAT source in this call, from the
 *    per-source network collectors of `src/utils/upstream.ts`); since
 *    contract 2.0 (5.1.0) the package keeps it off the wire and the
 *    measurement goes to the telemetry only.
 *
 * Multi-source responses (`find_equivalent`, `validate_codes`) carry ONE
 * BLOCK PER SOURCE (license segregation is a contract rule); their
 * `structuredContent.provenance` is an array. `derived` semantics: raw
 * upstream data that is only reshaped → `false`; server-computed values
 * (the `match_score`/`rank`/`groups` of find_equivalent, the transition-
 * table summary statistics of terminology_diff) → `true` + a
 * `derivation_note` saying exactly what the server did.
 *
 * Emission: `provenancedResult(...)` renders the three channels —
 * `structuredContent.provenance` + `attribution` (parseable, visible to
 * the model), `_meta` mirror under namespaced keys (out-of-band, zero
 * model tokens), and the compact text footer appended to the Markdown.
 */

import { z } from 'zod';
import type { CallToolResult } from '@modelcontextprotocol/server';
import {
  attributionList,
  CONCISE_BLOCK_JSON_SCHEMA,
  ConciseBlockSchema,
  createProvenanceContext,
  renderConcise,
  type CanonicalProvenance,
  type ConciseBlock,
  type Revision,
} from '@sbissoli/mcp-provenance';
import { cacheMetaFor, type FetchMeta } from './utils/fetch-meta.js';
import { retrievalFor } from './utils/upstream.js';
import { getEnv } from './utils/env.js';
import { WHO_ICD11_DEFAULT_RELEASE } from './clients/who-client.js';

/** Single provenance context for the server: `_meta` namespace, locale, timezone, mode. */
export const provenanceContext = createProvenanceContext({
  metaNamespace: 'com.sidneybissoli.medical',
  locale: 'en',
  timezone: 'utc',
  defaultMode: 'concise',
  // Contract 1.3 since step two of it (the imported schema accepted 1.3 since
  // 2.2.0): the concise block carries `revision` always (every preset sets
  // it), `notices` when the source has a caveat about the DATA, and `derived`
  // + `derivation_note` when this server computed — absent, not empty, when
  // there is nothing to say. License statements are NOT notices: they live in
  // NOTICE.md, the README and `info://licenses`. This server never passes
  // `field_sources` (1.2) — multi-source responses carry one block per source.
  // Contract 2.0 since 5.1.0 (step two; the 2.0 schema, with `retrieval`
  // declared and not required, has been on the wire since 5.0.0): the answer
  // carries provenance only. `retrieval` is still measured and passed in, but
  // the package drops it from the concise block, `_meta` and the footer; the
  // same measurement reaches the telemetry (blob11/double4/double5).
  contractVersion: '2.0',
});

/** Canonical envelope (post-validation). */
export type Provenance = CanonicalProvenance;

/** Namespaced `_meta` keys (stable — audit/UI consumers read by these keys). */
export const PROVENANCE_META_KEY = provenanceContext.metaKeys.provenance;
export const ATTRIBUTION_META_KEY = provenanceContext.metaKeys.attribution;

interface LicenseSpec {
  id: string | null;
  name: string;
  url: string | null;
  terms_url: string | null;
  verified_at: string;
}

interface MedicalSource {
  name: string;
  agency: string | null;
  database: string | null;
  /** Base endpoint effectively queried (null for bundled datasets). */
  endpoint: string | null;
  /** Canonical URL of the source (API base or dataset release page). */
  sourceUrl: () => string;
  license: LicenseSpec;
  /** Ready-to-use citation. `date` = retrieval date (UTC, YYYY-MM-DD). */
  citation: (date: string, detail?: string) => string;
  /**
   * Verbatim caveats the source publishes about the DATA (contract 1.3: they
   * reach the concise block and the footer). Never license statements — those
   * are terms of use and live in the fixed places (NOTICE.md, README,
   * `info://licenses`), not in every response.
   */
  notices: string[];
  /** Cache prefixes whose accesses belong to this source ([] = bundled). */
  cachePrefixes: string[];
  /** Default data_vintage when the caller does not pass one. */
  defaultVintage: () => string | null;
  /**
   * Can this data still change at the source (contract 1.3 `revision`)?
   * `current` for every source: `final` needs proof from the source (a
   * frozen file whose version the response names, or the source declaring
   * it) and is future work. `note` reuses what `terminology_versions`
   * already publishes about each source's release cycle.
   */
  revision: Revision;
}

/** Verbatim verification date of every license below (medical/docs/01). */
const VERIFIED_AT = '2026-08-08';

/**
 * NLM attribution statement — the wording the RxNav Terms of Service ask
 * applications to include, reproduced verbatim (docs/01 §3). A request to the
 * application, not a per-response requirement: it lives in NOTICE.md, the
 * README and `info://licenses` (tests keep the copies verbatim), not in
 * `notices`.
 */
export const NLM_STATEMENT =
  'This product uses publicly available data from the U.S. National Library of Medicine (NLM), ' +
  'National Institutes of Health, Department of Health and Human Services; NLM is not responsible ' +
  'for the product and does not endorse or recommend this or any other product.';

/**
 * LOINC §10 notice — required verbatim by the LOINC License; §10(a) asks an
 * online service (API) to make it available "in the license or terms of use"
 * (docs/01 §6), so it lives in NOTICE.md, the README and `info://licenses`,
 * not in `notices`. The LOINC citation still embeds it.
 */
export const LOINC_NOTICE =
  'This material contains content from LOINC (http://loinc.org). LOINC is copyright © Regenstrief ' +
  'Institute, Inc. and the Logical Observation Identifiers Names and Codes (LOINC) Committee and ' +
  'is available at no cost under the license at http://loinc.org/license. LOINC® is a registered ' +
  'United States trademark of Regenstrief Institute, Inc.';

/**
 * Source registry — one preset per upstream. Never use the WHO name or
 * emblem as endorsement (ICD-11 license §4.1); text-only attribution.
 */
export const MEDICAL_SOURCES = {
  WHO_ICD_API: {
    name: 'WHO ICD-API (ICD-11)',
    agency: 'WHO',
    database: 'ICD-11 MMS',
    endpoint: 'https://id.who.int/icd',
    sourceUrl: () => 'https://id.who.int/icd',
    license: {
      id: 'CC-BY-ND-3.0-IGO',
      name: 'Creative Commons Attribution-NoDerivatives 3.0 IGO (ICD-11 Terms of Use and License Agreement)',
      url: 'https://creativecommons.org/licenses/by-nd/3.0/igo/',
      terms_url: 'https://icd.who.int/en/docs/icd11-license.pdf',
      verified_at: VERIFIED_AT,
    },
    // §1.3 of the ICD-11 license fixes this citation; the retrieval clause
    // is additive (marked as ours per §1.2.5).
    citation: (date: string) =>
      'International Classification of Diseases, Eleventh Revision (ICD-11), World Health ' +
      'Organization (WHO) 2019. https://icd.who.int/browse11. Licensed under the Creative Commons ' +
      'Attribution-NoDerivatives 3.0 IGO licence (CC BY-ND 3.0 IGO). ' +
      `Retrieved via the WHO ICD-API on ${date}.`,
    // Verbatim service with code, title and URI (license §1.2.2–1.2.3) is how
    // this server complies with the license — stated in `info://licenses`, not
    // a caveat about the data.
    notices: [],
    cachePrefixes: ['icd11'],
    defaultVintage: () => getEnv('WHO_ICD11_RELEASE_ID') ?? WHO_ICD11_DEFAULT_RELEASE,
    revision: { status: 'current', note: 'WHO publishes a new ICD-11 release annually (usually Jan-Feb); this server queries one pinned release.' },
  },
  // ICF (PROGRESS.md 24.3): same API, credential and pinned release as ICD-11
  // (measured 2026-11-23), its own cache prefix so a mixed answer keeps one
  // block per linearization. License read 2026-11-23 at the WHO copyright page,
  // "Licensing of WHO Classifications": ICF is CC BY-ND 3.0 IGO, commercial and
  // non-commercial use "provided there is no adaptation of the codes and the
  // work is appropriately cited".
  WHO_ICF_API: {
    name: 'WHO ICD-API (ICF)',
    agency: 'WHO',
    database: 'ICF (International Classification of Functioning, Disability and Health)',
    endpoint: 'https://id.who.int/icd',
    sourceUrl: () => 'https://id.who.int/icd',
    license: {
      id: 'CC-BY-ND-3.0-IGO',
      name: 'Creative Commons Attribution-NoDerivatives 3.0 IGO (WHO licensing of WHO Classifications)',
      url: 'https://creativecommons.org/licenses/by-nd/3.0/igo/',
      terms_url: 'https://www.who.int/about/policies/publishing/copyright',
      verified_at: '2026-11-23',
    },
    citation: (date: string) =>
      'International Classification of Functioning, Disability and Health (ICF), World Health ' +
      'Organization (WHO). https://icd.who.int/browse/' +
      `${getEnv('WHO_ICD11_RELEASE_ID') ?? WHO_ICD11_DEFAULT_RELEASE}/icf/en. Licensed under the ` +
      'Creative Commons Attribution-NoDerivatives 3.0 IGO licence (CC BY-ND 3.0 IGO). ' +
      `Retrieved via the WHO ICD-API on ${date}.`,
    notices: [],
    cachePrefixes: ['icf'],
    defaultVintage: () => getEnv('WHO_ICD11_RELEASE_ID') ?? WHO_ICD11_DEFAULT_RELEASE,
    revision: { status: 'current', note: 'WHO publishes ICF inside the annual ICD-11 release; this server queries the same pinned release.' },
  },
  WHO_TRANSITION_TABLES: {
    name: 'WHO ICD-10 → ICD-11 transition tables (bundled)',
    agency: 'WHO',
    database: 'ICD-11 release files',
    endpoint: null,
    sourceUrl: () => 'https://icdcdn.who.int/static/releasefiles/2025-01/mapping.zip',
    license: {
      id: 'CC-BY-ND-3.0-IGO',
      name: 'ICD-11 Terms of Use and License Agreement (tables published within the ICD-11 release; the ICD-10 layer remains © WHO under its case-by-case licensing regime)',
      url: 'https://creativecommons.org/licenses/by-nd/3.0/igo/',
      terms_url: 'https://icd.who.int/en/docs/icd11-license.pdf',
      verified_at: VERIFIED_AT,
    },
    citation: (date: string, detail?: string) =>
      `WHO ICD-10 → ICD-11 transition tables, release ${detail ?? '2025-01'}, World Health ` +
      'Organization. Bundled dataset (TSV → JSON, content unaltered: codes, titles, and URIs ' +
      `preserved). Queried in-process on ${date}.`,
    notices: [
      'WHO: "Mapping tables show the correspondence between ICD-10 and ICD-11 codes. They are not intended for directly converting data from one revision to the other."',
    ],
    cachePrefixes: [],
    defaultVintage: () => null, // caller passes the live dataset version
    revision: { status: 'current', note: 'Bundled from one WHO release of the transition tables; ICD-10 itself is frozen (superseded by ICD-11).' },
  },
  DATASUS_CID10: {
    name: 'CID-10 V2008 (DataSUS, bundled)',
    agency: 'Ministério da Saúde do Brasil — DataSUS',
    database: 'CID-10 V2008',
    endpoint: null,
    sourceUrl: () => 'http://www2.datasus.gov.br/cid10/V2008/',
    license: {
      id: null,
      name: 'DataSUS CID-10 V2008 copyright terms — free use by system developers with credit and at no charge (© WHO; Brazilian Portuguese translation © CBCD/USP)',
      url: null,
      terms_url: 'http://www2.datasus.gov.br/cid10/V2008/copyright.htm',
      verified_at: VERIFIED_AT,
    },
    citation: (date: string) =>
      'CID-10 V2008 — Classificação Estatística Internacional de Doenças, 10ª Revisão. DataSUS / ' +
      'Ministério da Saúde do Brasil; Brazilian Portuguese translation by CBCD/USP; © World Health ' +
      `Organization. http://www2.datasus.gov.br/cid10/V2008/. Queried in-process on ${date}.`,
    notices: [],
    cachePrefixes: [],
    defaultVintage: () => 'V2008',
    revision: { status: 'current', note: 'Frozen since 2008: DataSUS has not published a successor to V2008.' },
  },
  NLM_RXNAV: {
    name: 'RxNorm (NLM RxNav API)',
    agency: 'U.S. National Library of Medicine',
    database: 'RxNorm',
    endpoint: 'https://rxnav.nlm.nih.gov/REST',
    sourceUrl: () => 'https://rxnav.nlm.nih.gov/REST',
    license: {
      id: null,
      name: 'Public-domain RxNorm content served free of charge via the NLM RxNav API (NLM Terms of Service)',
      url: null,
      terms_url: 'https://lhncbc.nlm.nih.gov/RxNav/TermsofService.html',
      verified_at: VERIFIED_AT,
    },
    citation: (date: string) =>
      `RxNorm, U.S. National Library of Medicine. Retrieved via the NLM RxNav API on ${date}.`,
    notices: [],
    cachePrefixes: ['rxnorm'],
    defaultVintage: () => null,
    revision: { status: 'current', note: 'RxNorm is released monthly (first Monday); concepts update with each release.' },
  },
  NLM_RXCLASS_ATC: {
    name: 'ATC via NLM RxClass',
    agency: 'U.S. National Library of Medicine',
    database: 'RxClass (WHO ATC)',
    endpoint: 'https://rxnav.nlm.nih.gov/REST',
    sourceUrl: () => 'https://rxnav.nlm.nih.gov/REST',
    license: {
      id: null,
      name: 'NLM Terms of Service (RxClass); ATC classification © WHO Collaborating Centre for Drug Statistics Methodology',
      url: null,
      terms_url: 'https://lhncbc.nlm.nih.gov/RxNav/TermsofService.html',
      verified_at: VERIFIED_AT,
    },
    citation: (date: string) =>
      'ATC classification © WHO Collaborating Centre for Drug Statistics Methodology, served via ' +
      `NLM RxClass. Retrieved on ${date}.`,
    notices: [],
    // ATC shares the RxNorm client/host, so its accesses land on the same
    // cache prefix; the aggregation is per-host, which is honest here.
    cachePrefixes: ['rxnorm'],
    defaultVintage: () => null,
    revision: { status: 'current', note: 'The WHO ATC classification is updated annually.' },
  },
  NLM_MESH: {
    name: 'MeSH (NLM Linked Data API)',
    agency: 'U.S. National Library of Medicine',
    database: 'MeSH RDF',
    endpoint: 'https://id.nlm.nih.gov/mesh',
    sourceUrl: () => 'https://id.nlm.nih.gov/mesh',
    license: {
      id: null,
      name: 'NLM Terms and Conditions — MeSH is a U.S. government work, free of charge',
      url: null,
      terms_url: 'https://www.nlm.nih.gov/databases/download/terms_and_conditions.html',
      verified_at: VERIFIED_AT,
    },
    citation: (date: string) =>
      'MeSH (Medical Subject Headings), U.S. National Library of Medicine. ' +
      `Retrieved via the MeSH Linked Data API on ${date}.`,
    notices: [],
    cachePrefixes: ['mesh'],
    defaultVintage: () => null,
    revision: { status: 'current', note: 'MeSH is released annually (November).' },
  },
  CLINICALTABLES_LOINC: {
    name: 'LOINC via NLM Clinical Tables',
    agency: 'U.S. National Library of Medicine',
    database: 'Clinical Tables (LOINC)',
    endpoint: 'https://clinicaltables.nlm.nih.gov/api',
    sourceUrl: () => 'https://clinicaltables.nlm.nih.gov/api',
    license: {
      id: null,
      name: 'LOINC License (content © Regenstrief Institute, Inc. and the LOINC Committee; served via the free NLM Clinical Tables API)',
      url: 'https://loinc.org/license/',
      terms_url: 'https://clinicaltables.nlm.nih.gov/',
      verified_at: VERIFIED_AT,
    },
    citation: (date: string) =>
      `LOINC content retrieved via the NLM Clinical Tables API on ${date}. ${LOINC_NOTICE}`,
    notices: [],
    cachePrefixes: ['loinc'],
    defaultVintage: () => null,
    revision: { status: 'current', note: 'LOINC is released bi-annually; the release served varies by NLM update cycle.' },
  },
  SERVER_METADATA: {
    name: 'medical-terminologies-mcp (server-maintained metadata)',
    agency: null,
    database: null,
    endpoint: null,
    sourceUrl: () => 'https://github.com/SidneyBissoli/medical-terminologies-mcp',
    license: {
      id: 'MIT',
      name: 'MIT (server code and server-maintained metadata; terminology content keeps its own licenses)',
      url: 'https://github.com/SidneyBissoli/medical-terminologies-mcp/blob/main/LICENSE',
      terms_url: null,
      verified_at: VERIFIED_AT,
    },
    citation: (date: string) =>
      'medical-terminologies-mcp — server-maintained metadata (not terminology content). ' +
      `https://github.com/SidneyBissoli/medical-terminologies-mcp. Generated on ${date}.`,
    notices: [],
    cachePrefixes: [],
    defaultVintage: () => null,
    revision: { status: 'current', note: null },
  },
} satisfies Record<string, MedicalSource>;

export type MedicalSourceKey = keyof typeof MEDICAL_SOURCES;

export interface MedicalProvenanceOptions {
  /** Dataset identity within the source (e.g. bundled dataset version). */
  dataset?: { id?: string | null; version?: string | null; name?: string | null };
  /** Version/release of the data as exposed by the source. */
  dataVintage?: string | null;
  /** Extra detail interpolated into the citation (e.g. dataset release). */
  citationDetail?: string;
  /** Server-side derivation: what was computed beyond reshaping. */
  derived?: { note: string };
}

/**
 * Builds the canonical provenance block for one source of one tool
 * response. `retrieved_at`/`served_from_cache` come from the ambient
 * fetch-meta collector, filtered to the source's cache prefixes.
 */
export function medicalProvenance(
  key: MedicalSourceKey,
  opts: MedicalProvenanceOptions = {},
): Provenance {
  const src: MedicalSource = MEDICAL_SOURCES[key];
  const meta: FetchMeta = cacheMetaFor(src.cachePrefixes);
  const date = meta.retrievedAt.toISOString().slice(0, 10);

  return provenanceContext.build({
    source: {
      name: src.name,
      agency: src.agency,
      database: src.database,
      endpoint: src.endpoint,
    },
    source_url: src.sourceUrl(),
    ...(opts.dataset !== undefined
      ? {
          dataset: {
            id: opts.dataset.id ?? null,
            version: opts.dataset.version ?? null,
            name: opts.dataset.name ?? null,
          },
        }
      : {}),
    data_vintage: opts.dataVintage !== undefined ? opts.dataVintage : src.defaultVintage(),
    retrieved_at: meta.retrievedAt,
    // The network diagnostics of THIS source in this call (per-source
    // collectors keyed like the cache); the package derives `unstable`.
    retrieval: retrievalFor(src.cachePrefixes),
    citation: src.citation(date, opts.citationDetail),
    license: src.license,
    notices: src.notices,
    revision: src.revision,
    derived: opts.derived !== undefined,
    ...(opts.derived !== undefined ? { derivation_note: opts.derived.note } : {}),
    served_from_cache: src.cachePrefixes.length === 0 ? null : meta.servedFromCache,
  });
}

/**
 * Assembles the full MCP success result with the three provenance
 * channels. `text` is the tool's Markdown (footer appended); `structured`
 * is the tool's typed payload (`provenance` + `attribution` appended).
 * Pass an ARRAY of blocks for multi-source responses — the wire shape
 * follows the input shape (object vs array), matching the tool's
 * outputSchema (`withProvenance` vs `withProvenanceMulti`).
 */
export function provenancedResult(opts: {
  text: string;
  structured: Record<string, unknown>;
  provenance: Provenance | Provenance[];
}): CallToolResult {
  const blocks = Array.isArray(opts.provenance) ? opts.provenance : [opts.provenance];
  if (blocks.length === 0) {
    throw new Error('provenancedResult requires at least one provenance block');
  }
  const rendered = blocks.map((b) => renderConcise(b));
  const provOut: ConciseBlock | ConciseBlock[] = Array.isArray(opts.provenance)
    ? rendered
    : rendered[0];
  const attribution = attributionList(blocks);
  return {
    content: [{ type: 'text', text: `${opts.text}\n\n${provenanceContext.footer(blocks)}` }],
    structuredContent: { ...opts.structured, provenance: provOut, attribution },
    _meta: {
      [PROVENANCE_META_KEY]: provOut,
      [ATTRIBUTION_META_KEY]: attribution,
    },
  };
}

/**
 * This server's wording for the top-level keys of the concise block. Typed
 * against the package's shape on purpose: a key the contract adds and this
 * map does not describe fails to compile, instead of reaching the client
 * undescribed.
 */
const BLOCK_DESCRIPTIONS: Record<keyof typeof ConciseBlockSchema.shape, string> = {
  source: 'Official upstream source of this data',
  source_url: 'Canonical URL of the source (API base or dataset release)',
  data_vintage: 'Version/release of the data as exposed by the source; null when not exposed',
  retrieved_at:
    'Real instant of the upstream extraction (ISO-8601, UTC). Responses served from cache keep the ORIGINAL fetch instant.',
  retrieval:
    'Not emitted since provenance contract 2.0; kept as an optional key for compatibility with the 1.x schema',
  citation: 'Ready-to-use citation/attribution string',
  license: 'License / legal regime of the data',
  field_sources:
    'Present only when the response joins parts from different origins or extraction instants: for each group of fields, its URL, extraction instant and whether it came from cache. Absent in single-origin responses',
  notices:
    'Caveats the source publishes about the data, verbatim (license statements are not repeated here; see the info://licenses resource). Absent when there is none',
  derived:
    'Present (true) only when this server computed the value (e.g. a ranking or summary statistics) instead of passing on what the source returned',
  derivation_note: 'What this server computed; present together with derived',
  revision:
    'Whether the data can still change at the source: current = the version in force, the source may revise it; provisional = preliminary; final = will not change. Absent when unknown',
};

/** The subset of JSON Schema the walker reads: descriptions, and where the children are. */
interface JsonSchemaNode {
  description?: string;
  type?: string | readonly string[];
  properties?: Record<string, JsonSchemaNode>;
  items?: JsonSchemaNode;
  oneOf?: readonly JsonSchemaNode[];
}

/**
 * Grafts descriptions onto a zod schema, node by node, from the JSON Schema
 * the package publishes for the same projection (`overrides` win at the top
 * level). The SHAPE — keys, types, strictness — stays the package's.
 */
function describeFromJsonSchema(
  schema: z.ZodType,
  node: JsonSchemaNode | undefined,
  overrides: Partial<Record<string, string>> = {},
  /** Description of THIS node; `undefined` = the JSON Schema's, `''` = none (the parent carries it). */
  text: string | undefined = node?.description,
): z.ZodType {
  let out: z.ZodType;
  if (schema instanceof z.ZodNullable) {
    // `x | null` is `oneOf: [x, null]` (retrieval) or `type: [x, "null"]` (vintage).
    const inner = node?.oneOf ? node.oneOf.find((n) => n.type !== 'null') : node;
    out = describeFromJsonSchema(schema.unwrap() as z.ZodType, inner, {}, '').nullable();
  } else if (schema instanceof z.ZodOptional) {
    // Optional keys (`field_sources`, `served_from_cache`, and the 1.3 keys
    // `notices`, `derived`, `derivation_note`, `revision`): stay optional.
    out = describeFromJsonSchema(schema.unwrap() as z.ZodType, node, {}, '').optional();
  } else if (schema instanceof z.ZodArray) {
    // `clone` keeps the array's checks (`field_sources` is `.min(1)`); a fresh
    // `z.array` would drop them and the wire schema would lose `minItems`.
    out = schema.clone({
      ...schema.def,
      element: describeFromJsonSchema(schema.element as z.ZodType, node?.items),
    });
  } else if (schema instanceof z.ZodObject) {
    out = z.strictObject(
      Object.fromEntries(
        Object.entries(schema.shape).map(([key, child]) => [
          key,
          describeFromJsonSchema(
            child as z.ZodType,
            node?.properties?.[key],
            {},
            overrides[key] ?? node?.properties?.[key]?.description,
          ),
        ]),
      ),
    );
  } else {
    out = schema;
  }
  return text ? out.describe(text) : out;
}

/**
 * Concise projection of a block — the shape embedded in `structuredContent`
 * and `_meta`, and the `provenance` node of every tool's `outputSchema`.
 *
 * The shape is the package's `ConciseBlockSchema`, NOT a transcription.
 * Until 1.14.0 this module transcribed the six v1.0 keys by hand; the SDK
 * converts the zod to a sealed JSON Schema (`additionalProperties: false`),
 * and raising the package to a contract with a new key (v1.1, `retrieval`)
 * without touching the transcription made EVERY tool fail the output-
 * contract gate ("must NOT have additional properties", 64 tests — the
 * package's own header records "medical 64 falhas"). Importing the shape
 * means a new key arrives together with the lib that emits it. Descriptions
 * are this server's wording at the top level and the package's own text
 * underneath (the `retrieval` sub-fields).
 */
export const provenanceBlockSchema = describeFromJsonSchema(
  ConciseBlockSchema,
  CONCISE_BLOCK_JSON_SCHEMA,
  BLOCK_DESCRIPTIONS,
) as typeof ConciseBlockSchema;

/**
 * Extends a single-source tool's output schema with the provenance channel
 * of the portfolio contract: the concise block + the `attribution` URL list
 * (MCP RFC #711). Every successful response carries both.
 */
export function withProvenance<T extends z.ZodObject<z.ZodRawShape>>(schema: T) {
  return schema.extend({
    provenance: provenanceBlockSchema.describe(
      'Provenance block: source, URL, data vintage, extraction instant, citation, license',
    ),
    attribution: z
      .array(z.string())
      .describe('Canonical source URLs of this response (attribution list)'),
  });
}

/**
 * Multi-source variant (`find_equivalent`, `validate_codes`): one block
 * per upstream source that contributed data — license segregation is a
 * contract rule, so blocks are never merged.
 */
export function withProvenanceMulti<T extends z.ZodObject<z.ZodRawShape>>(schema: T) {
  return schema.extend({
    provenance: z
      .array(provenanceBlockSchema)
      .describe(
        'One provenance block per upstream source that contributed to this response (licenses are never merged)',
      ),
    attribution: z
      .array(z.string())
      .describe('Canonical source URLs of this response (attribution list)'),
  });
}
