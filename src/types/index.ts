import { z } from 'zod';

// ============================================================================
// Shared building blocks
// ============================================================================

const SupportedLanguageSchema = z
  .enum(['en', 'es', 'pt', 'fr', 'de', 'it', 'zh', 'ja', 'ar', 'ru'])
  .describe(
    "Language code (default: en). Returns the source's OFFICIAL translation when it exists (e.g. 'pt' for official Portuguese); content is never machine-translated.",
  );

// find_equivalent's search scope. `icf` entered in 2.7.0 (PROGRESS.md 24.3b),
// LAST so the tie-break order of the four older terminologies is unchanged.
const TerminologyEnum = z.enum(['icd11', 'loinc', 'rxnorm', 'mesh', 'icf']);

/**
 * A numeric identifier that clients send either as the string the source
 * publishes ("161") or as a JSON integer (161). Measured in production
 * 2026-09-28: every `contrato` refusal of `rxnorm_concept` from real
 * connectors (45 in 35 days) was the identifier as a number and/or a boolean
 * as text — callers that meant the right thing and were turned away. The
 * handler always receives the string; the advertised input schema says both.
 */
function numericIdSchema(label: string) {
  return z
    .union(
      [
        z.string().regex(/^\d+$/, `${label} must be numeric (digits only)`),
        z.number().int().nonnegative(),
      ],
      { error: `${label} must be numeric: a string of digits or a non-negative integer` }
    )
    .transform((v) => String(v));
}

/** A boolean that also accepts the strings "true" / "false" (same measurement as above). */
const lenientBoolean = z.union([
  z.boolean(),
  z.enum(['true', 'false']).transform((v) => v === 'true'),
]);

const RxCUISchema = numericIdSchema('RxCUI');

const LOINCNumberSchema = z
  .string()
  .regex(/^\d{1,5}-\d$/, 'Invalid LOINC number; expected format like "2339-0"');

const MeSHIdSchema = z
  .string()
  .regex(/^D\d+$/, 'Invalid MeSH descriptor ID; expected "D" followed by digits (e.g., D015242)');

const maxResults = (defaultValue: number, max = 100) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .default(defaultValue)
    .describe(`Maximum number of results (1-${max}). Default: ${defaultValue}`);

// Pagination of the searches (owner's decision 2026-12-02, option C): the
// searches whose source hands over the whole ranked list (WHO ICD-11/ICF,
// RxNav, the bundled CID-10) or pages it itself (Clinical Tables LOINC:
// count/offset, measured 2026-12-02) take `offset`; mesh_search does not —
// the NLM /lookup/descriptor has no offset (an `offset` sent is ignored and the
// same first page comes back, measured 2026-12-02).
const offsetParam = (max?: number) => {
  const base = z.number().int().min(0);
  return (max === undefined ? base : base.max(max))
    .optional()
    .default(0)
    .describe(
      'Number of results to skip, to read the next page: pass `next_offset` from the previous answer, keeping the other arguments. Default: 0' +
        (max === undefined ? '' : ` (at most ${max}: the source serves at most the first ${max + 100} results)`),
    );
};

/**
 * Clinical Tables serves at most the first 7,500 results of a search
 * (offset + count <= 7500; offset 7499 + count 5 = "Bad request", measured
 * 2026-12-02) and max_results is at most 100.
 */
export const LOINC_MAX_OFFSET = 7400;

const offsetOut = z.number().int().describe('Results skipped before the first one returned (the `offset` asked for).');
const nextOffsetOut = z
  .number()
  .int()
  .nullable()
  .describe('`offset` that returns the next page with the same arguments; null when this page reaches the end of the results.');

/**
 * The WHO search cuts long match lists (`resultChopped`; the ICD-11 MMS
 * search stops at 50, measured 2026-12-02) and has no offset: what was cut is
 * out of reach, so total_count is then a floor and the last page is the end
 * of what the WHO returned, not of what matches.
 */
const resultChoppedOut = z
  .boolean()
  .describe(
    'true when the WHO cut the list of matches (the ICD-11 search returns at most 50): total_count is then a floor, the pages end where the WHO cut, and more matches exist out of reach — narrow the query or use `within`. false when the list is complete.',
  );

/** `offset` + count shown + total → the next page, or null at the end. */
export const nextOffset = (offset: number, shown: number, total: number): number | null =>
  shown > 0 && offset + shown < total ? offset + shown : null;

// ============================================================================
// ICD-11 params
// ============================================================================

// PROGRESS.md 24.4b: bound a search to branches of the hierarchy (the WHO's
// own subtreesFilter for ICD-11/ICF; an in-memory range for CID-10).
const withinSchema = (what: string) =>
  z
    .array(z.string().trim().min(1))
    .min(1)
    .max(10)
    .optional()
    .describe(what);

/** The branches that bounded a search, as the source resolved them. */
export const WithinBranchSchema = z.object({
  value: z.string().describe('The branch as sent in `within`.'),
  code: z.string().nullable().describe('Code of the branch entity (chapter number, block range or category code); null when it has none.'),
  title: z.string(),
  uri: z.string().nullable().describe('Entity URI of the branch; null for CID-10 (bundled, no URIs).'),
});

export const ICD11SearchParamsSchema = z.object({
  query: z.string().min(1).describe('Search text (disease name, symptom, or keyword)'),
  language: SupportedLanguageSchema.optional().default('en'),
  max_results: maxResults(25),
  offset: offsetParam(),
  within: withinSchema(
    'Only search these branches of ICD-11 and their descendants (up to 10): a chapter number ("06", "V"), a block range ("5A10-5A14"), a category code ("5A11") or an entity URI. Uses the WHO search subtree filter. A branch that does not exist is an error, never a silent unbounded search.',
  ),
}).strict();

export const ICD11LookupParamsSchema = z
  .object({
    code: z.string().min(1).optional().describe('ICD-11 code (e.g., "BA00", "1A00")'),
    uri: z.string().url().optional().describe('Full ICD-11 foundation URI'),
    language: SupportedLanguageSchema.optional().default('en'),
  })
  .strict()
  .refine((data) => Boolean(data.code) || Boolean(data.uri), {
    message: 'Either "code" or "uri" must be provided',
  });

// `uri` entered on 2026-09-13: the tool's own `parents` answer hands back
// blocks with `code` empty and only a `uri`/`code_range`, and the only way
// to keep walking from one of those was a code the API could not resolve.
// Same shape as ICD11LookupParamsSchema: code OR uri, plus language.
export const ICD11HierarchyParamsSchema = z
  .object({
    code: z
      .string()
      .min(1)
      .optional()
      .describe('ICD-11 code (e.g., "BA00", "5A11") or block range (e.g., "5A10-5A2Y")'),
    uri: z
      .string()
      .url()
      .optional()
      .describe('Entity URI as returned by icd11_lookup, icd11_search or a previous icd11_hierarchy call'),
    direction: z
      .enum(['parents', 'children'])
      .describe('Direction: "parents" for ancestors, "children" for subtypes'),
    language: SupportedLanguageSchema.optional().default('en'),
  })
  .strict()
  .refine((data) => Boolean(data.code) || Boolean(data.uri), {
    message: 'Either "code" or "uri" must be provided',
  });

export const ICD11ChaptersParamsSchema = z.object({
  language: SupportedLanguageSchema.optional().default('en'),
}).strict();

export const ICD11PostcoordinationParamsSchema = z.object({
  code: z.string().min(1).describe('ICD-11 code to get postcoordination info for'),
}).strict();

// ============================================================================
// ICD-11 output schemas (structuredContent)
// ============================================================================

const ICD11MatchingPVSchema = z.object({
  property_id: z.string(),
  label: z.string(),
  score: z.number(),
  important: z.boolean().optional(),
});

export const ICD11SearchOutputSchema = z.object({
  query: z.string().describe('The search text as submitted.'),
  within: z.array(WithinBranchSchema).describe('The branches that bounded the search, resolved at the WHO; empty when the search was unbounded.'),
  total_count: z
    .number()
    .int()
    .describe('Number of entities the WHO search returned, before the max_results cap; a floor when result_chopped is true.'),
  result_chopped: resultChoppedOut,
  offset: offsetOut,
  next_offset: nextOffsetOut,
  entities: z.array(
    z.object({
      code: z.string().nullable(),
      title: z.string(),
      score: z.number(),
      uri: z.string(),
      is_leaf: z.boolean(),
      matching_pvs: z.array(ICD11MatchingPVSchema),
    }),
  ).describe('Matching ICD-11 MMS entities in WHO relevance order, at most max_results, starting after `offset`.'),
});

const ICD11LabelRefSchema = z.object({
  uri: z.string().describe('URI of the entity this term comes from: the referenced entity when the WHO names one (release URI, else foundation URI), otherwise the entity being looked up itself — which is the case for most inclusions and index terms.'),
  label: z.string(),
});

export const ICD11LookupOutputSchema = z.object({
  code: z.string().nullable().describe('ICD-11 MMS code (e.g. "BA00"); null for blocks and chapters, which have a code_range instead.'),
  code_range: z.string().nullable().describe('Code range of a block or chapter (e.g. "BA00-BA0Z"); null for coded categories.'),
  uri: z.string().describe('WHO ICD-11 entity URI.'),
  title: z.string().describe('Official title in the requested language ("Unknown" when the WHO returns none).'),
  class_kind: z.string().nullable().describe('WHO class kind (e.g. "chapter", "block", "category"); null when the WHO does not state it.'),
  block_id: z.string().nullable().describe('WHO block identifier for blocks; null otherwise.'),
  definition: z.string().nullable().describe('Official short definition; null when the WHO publishes none.'),
  long_definition: z.string().nullable().describe('Official detailed description; null when the WHO publishes none.'),
  diagnostic_criteria: z.string().nullable().describe('Official diagnostic criteria text; null when the WHO publishes none.'),
  coding_note: z.string().nullable().describe('Official coding note; null when the WHO publishes none.'),
  exclusions: z.array(ICD11LabelRefSchema).describe('Exclusion entries (conditions coded elsewhere), each with its URI and label.'),
  inclusions: z.array(ICD11LabelRefSchema).describe('Inclusion entries (synonyms and terms included under this entity), each with its URI and label.'),
  index_terms: z.array(ICD11LabelRefSchema).describe('Index terms that lead to this entity, each with its URI and label.'),
  browser_url: z.string().nullable().describe('Link to the entity in the WHO ICD-11 browser; null when the WHO returns none.'),
});

export const ICD11HierarchyOutputSchema = z.object({
  code: z.string().describe('The code, block range or URI the walk started from, as submitted.'),
  direction: z.enum(['parents', 'children']).describe('Direction walked: parents (ancestors) or children (subtypes).'),
  entities: z.array(
    z.object({
      code: z.string().nullable(),
      code_range: z.string().nullable(),
      title: z.string(),
      uri: z.string(),
    }),
  ).describe('Direct parents or children of the entity; empty when it has none. Entries the WHO failed to return are left out.'),
});

export const ICD11ChaptersOutputSchema = z.object({
  chapters: z.array(
    z.object({
      number: z.number().int(),
      uri: z.string(),
      code: z.string().nullable(),
      code_range: z.string().nullable(),
      title: z.string().nullable(),
      error: z.string().nullable(),
    }),
  ).describe('Top-level ICD-11 MMS chapters in WHO order; a chapter the WHO failed to return keeps its number and URI, with error set and the other fields null.'),
});

export const ICD11PostcoordinationOutputSchema = z.object({
  code: z.string().describe('The ICD-11 code as submitted.'),
  axes: z.array(
    z.object({
      axis_name: z.string(),
      required: z.boolean(),
      allow_multiple: z.boolean(),
      value_count: z.number().int().nullable(),
    }),
  ).describe('Postcoordination axes the WHO allows for this code; empty when it has none or the WHO has no postcoordination info for it.'),
});

export type ICD11SearchOutput = z.infer<typeof ICD11SearchOutputSchema>;
export type ICD11LookupOutput = z.infer<typeof ICD11LookupOutputSchema>;
export type ICD11HierarchyOutput = z.infer<typeof ICD11HierarchyOutputSchema>;
export type ICD11ChaptersOutput = z.infer<typeof ICD11ChaptersOutputSchema>;
export type ICD11PostcoordinationOutput = z.infer<typeof ICD11PostcoordinationOutputSchema>;

// ============================================================================
// ICF (PROGRESS.md 24.3) — WHO International Classification of Functioning,
// Disability and Health, served by the same ICD-API as ICD-11.
// ============================================================================

/**
 * ICF category code: the component letter (b body functions, s body
 * structures, d activities and participation, e environmental factors) and
 * 1-5 digits (`b280`, `b28013`, `d450`, `e1101`, chapter `d4`). Qualifiers
 * (`d4509.qp8`) are not lookup keys.
 */
const ICFCodeSchema = z
  .string()
  .trim()
  .regex(
    /^[bsde]\d{1,5}$/i,
    'Invalid ICF code; expected a component letter (b, s, d, e) and 1-5 digits, e.g. "d450" or "b28013" (qualifiers such as ".qp8" are not part of the code)',
  );

export const ICFSearchParamsSchema = z.object({
  query: z.string().min(1).describe('Search text (a function, activity, body structure or environmental factor, e.g. "walking")'),
  language: SupportedLanguageSchema.optional().default('en'),
  max_results: maxResults(25),
  offset: offsetParam(),
  within: withinSchema(
    'Only search these branches of ICF and their descendants (up to 10): a category code ("d450", "b280") or an ICF entity URI. Uses the WHO search subtree filter. A branch that does not exist is an error, never a silent unbounded search.',
  ),
}).strict();

export const ICFLookupParamsSchema = z
  .object({
    code: ICFCodeSchema.optional().describe('ICF category code (e.g. "d450", "b28013")'),
    uri: z
      .string()
      .url()
      .regex(
        /^https?:\/\/id\.who\.int\/icd\/release\/11\/[^/]+\/icf(\/|$)/,
        'Not an ICF URI; expected http://id.who.int/icd/release/11/<release>/icf/<id> (ICD-11 URIs go to icd11_lookup)',
      )
      .optional()
      .describe('ICF entity URI as returned by icf_search or a previous icf_lookup'),
    language: SupportedLanguageSchema.optional().default('en'),
  })
  .strict()
  .refine((data) => Boolean(data.code) || Boolean(data.uri), {
    message: 'Either "code" or "uri" must be provided',
  });

const ICFComponentSchema = z
  .enum(['body_functions', 'body_structures', 'activities_participation', 'environmental_factors'])
  .nullable()
  .describe('ICF component, read from the code letter (b, s, d, e); null when the entity has no code (chapters and blocks).');

export const ICFSearchOutputSchema = z.object({
  query: z.string().describe('The search text as submitted.'),
  within: z.array(WithinBranchSchema).describe('The branches that bounded the search, resolved at the WHO; empty when the search was unbounded.'),
  total_count: z
    .number()
    .int()
    .describe('Number of entities the WHO search returned, before the max_results cap; a floor when result_chopped is true.'),
  result_chopped: resultChoppedOut,
  offset: offsetOut,
  next_offset: nextOffsetOut,
  entities: z.array(
    z.object({
      code: z.string().nullable().describe('ICF code (e.g. "d450"); null for entries without a code.'),
      title: z.string().describe('Official title in the requested language.'),
      component: ICFComponentSchema,
      score: z.number().describe('WHO search relevance score.'),
      uri: z.string().describe('WHO ICF entity URI; pass it to icf_lookup.'),
      is_leaf: z.boolean().describe('True when the category has no subcategories.'),
    }),
  ).describe('Matching ICF entities in WHO relevance order, at most max_results, starting after `offset`.'),
});

export const ICFLookupOutputSchema = z.object({
  code: z.string().nullable().describe('ICF code (e.g. "d450"); null for chapters and blocks, which have a code_range instead.'),
  code_range: z.string().nullable().describe('Code range of a block (e.g. "d450-d469"); null for coded categories.'),
  uri: z.string().describe('WHO ICF entity URI.'),
  title: z.string().describe('Official title in the requested language ("Unknown" when the WHO returns none).'),
  component: ICFComponentSchema,
  class_kind: z.string().nullable().describe('WHO class kind (e.g. "chapter", "block", "category"); null when the WHO does not state it.'),
  definition: z.string().nullable().describe('Official definition; null when the WHO publishes none.'),
  exclusions: z.array(ICD11LabelRefSchema).describe('Exclusion entries (coded elsewhere in ICF), each with its URI and label.'),
  inclusions: z.array(ICD11LabelRefSchema).describe('Inclusion entries (what this category covers), each with its URI and label.'),
  browser_url: z.string().nullable().describe('Link to the entity in the WHO ICF browser; null when the WHO returns none.'),
});

export type ICFSearchOutput = z.infer<typeof ICFSearchOutputSchema>;
export type ICFLookupOutput = z.infer<typeof ICFLookupOutputSchema>;

// ============================================================================
// LOINC params
// ============================================================================

export const LOINCSearchParamsSchema = z.object({
  query: z.string().min(1).describe('Search term (test name, keyword, or partial LOINC code)'),
  max_results: maxResults(25),
  offset: offsetParam(LOINC_MAX_OFFSET),
}).strict();

/** Shared shape for loinc_details / loinc_answers / loinc_panels */
export const LOINCByCodeParamsSchema = z.object({
  loinc_num: LOINCNumberSchema.describe('LOINC number (e.g., "2339-0")'),
}).strict();

// ============================================================================
// LOINC output schemas (structuredContent)
// ============================================================================

// Every text field below is passed through from NLM Clinical Tables; a field
// the source leaves blank comes back as an empty string, never null. Five axes
// the source does not serve at all are always empty (LOINC_FIELDS_NOT_SERVED).
const LOINCItemOutputSchema = z.object({
  loinc_num: z.string().describe('LOINC number (e.g. "2339-0").'),
  long_common_name: z.string().describe('LOINC Long Common Name, the full human-readable name of the term.'),
  short_name: z.string().describe('LOINC short name; empty when the source has none.'),
  component: z.string().describe('LOINC axis 1, Component: what is measured or observed (e.g. "Glucose").'),
  property: z.string().describe('LOINC axis 2, Property: the kind of quantity (e.g. "MCnc" = mass concentration).'),
  time_aspect: z.string().describe("LOINC axis 3, Time. Not served: the NLM Clinical Tables LOINC API has no such field (its documented field list, read 2026-11-28), so this is always an empty string. The term's page on loinc.org has it."),
  system: z.string().describe("LOINC axis 4, System (specimen). Not served: the NLM Clinical Tables LOINC API has no such field (its documented field list, read 2026-11-28), so this is always an empty string. The term's page on loinc.org has it."),
  scale_type: z.string().describe("LOINC axis 5, Scale. Not served: the NLM Clinical Tables LOINC API has no such field (its documented field list, read 2026-11-28), so this is always an empty string. The term's page on loinc.org has it."),
  method_type: z.string().describe('LOINC axis 6, Method; empty when the term specifies none.'),
  class: z.string().describe("LOINC class. Not served: the NLM Clinical Tables LOINC API has no such field (its documented field list, read 2026-11-28), so this is always an empty string. The term's page on loinc.org has it."),
  status: z.string().describe('LOINC term status. Not served: the NLM Clinical Tables LOINC API has no such field (its documented field list, read 2026-11-28), so this is always an empty string. The term\'s page on loinc.org has it. A retired term is still recognizable: its long common name starts with "Deprecated".'),
  // LOINC License §10 pass-through: some LOINC terms carry third-party
  // copyright (e.g. survey instruments like PHQ-9). When Clinical Tables
  // exposes EXTERNAL_COPYRIGHT_NOTICE for a term, it is served verbatim
  // alongside the term; null when the term carries none.
  external_copyright_notice: z
    .string()
    .nullable()
    .describe('Third-party copyright notice the term carries, served verbatim (LOINC License §10); null when it carries none.'),
});

export const LOINCSearchOutputSchema = z.object({
  query: z.string().describe('The search term as submitted.'),
  total_count: z.number().int().describe('Total number of LOINC terms matching the query at the source, which may exceed the items returned.'),
  shown_count: z.number().int().describe('Number of terms returned in items (at most max_results).'),
  offset: offsetOut,
  next_offset: nextOffsetOut.describe('`offset` that returns the next page with the same arguments; null at the end of the results, or past the first 7,500 (the most the source serves).'),
  items: z.array(LOINCItemOutputSchema).describe('Matching LOINC terms in source relevance order, starting after `offset`.'),
});

export const LOINCDetailsOutputSchema = LOINCItemOutputSchema;

export const LOINCAnswersOutputSchema = z.object({
  loinc_num: z.string().describe('The LOINC number as submitted.'),
  answers: z.array(
    z.object({
      sequence: z.number().int().describe('Display order in the answer list (1-based).'),
      answer_code: z.string().describe('LOINC answer code (LA…), e.g. "LA18976-3".'),
      answer_string: z.string(),
      score: z
        .number()
        .nullable()
        .describe('Numeric score for scored instruments (PHQ-9 items: 0-3); null when the answer list carries none.'),
    }),
  ).describe('Answer list of the question in display order; empty when the code exists but has no answer list.'),
});

const LOINCPanelOutputSchema = z.object({
  loinc_num: z.string(),
  name: z.string(),
  items: z.array(
    z.object({
      sequence: z.number().int().describe('Position in the form (1-based), i.e. display order.'),
      loinc_num: z.string(),
      name: z.string(),
      required: z
        .boolean()
        .nullable()
        .describe('Whether the item is required; null when the source form definition does not state it (the case for every panel the API serves today).'),
    }),
  ),
});

export const LOINCPanelsOutputSchema = z.object({
  loinc_num: z.string().describe('The LOINC number as submitted.'),
  panel: LOINCPanelOutputSchema.nullable().describe('Panel/form definition with its member items; null when no panel structure is found for the code (not a panel, or no definition available).'),
});

export type LOINCSearchOutput = z.infer<typeof LOINCSearchOutputSchema>;
export type LOINCDetailsOutput = z.infer<typeof LOINCDetailsOutputSchema>;
export type LOINCAnswersOutput = z.infer<typeof LOINCAnswersOutputSchema>;
export type LOINCPanelsOutput = z.infer<typeof LOINCPanelsOutputSchema>;

// ============================================================================
// RxNorm params
// ============================================================================

export const RxNormSearchParamsSchema = z.object({
  query: z.string().min(1).describe('Drug name to search (brand or generic)'),
  max_results: maxResults(25),
  offset: offsetParam(),
}).strict();

export const RxNormConceptParamsSchema = z.object({
  rxcui: RxCUISchema.describe('RxNorm Concept Unique Identifier (string of digits or integer, e.g. "161" or 161)'),
  include_related: lenientBoolean
    .optional()
    .default(false)
    .describe('Include related concepts (ingredients, brands, dose forms). Default false; true/false, also accepted as the strings "true"/"false"'),
}).strict();

/** Shared shape for rxnorm_ingredients / rxnorm_classes */
export const RxNormByRxcuiParamsSchema = z.object({
  rxcui: RxCUISchema.describe('RxCUI of the drug'),
}).strict();

export const RxNormNDCParamsSchema = z
  .object({
    rxcui: RxCUISchema.optional().describe('RxCUI to get NDC codes for'),
    ndc: z
      .string()
      .min(1)
      .optional()
      .describe('NDC code to look up RxCUI (alternative to rxcui)'),
  })
  .strict()
  .refine((data) => Boolean(data.rxcui) || Boolean(data.ndc), {
    message: 'Either "rxcui" or "ndc" must be provided',
  });

// ============================================================================
// RxNorm output schemas (structuredContent)
// ============================================================================

const RxNormDrugOutputSchema = z.object({
  rxcui: z.string(),
  name: z.string(),
  synonym: z.string(),
  tty: z.string(),
  language: z.string(),
});

export const RxNormSearchOutputSchema = z.object({
  query: z.string().describe('The drug name as submitted.'),
  total_count: z.number().int().describe('Number of distinct concepts RxNav returned for the name, before the max_results cap.'),
  offset: offsetOut,
  next_offset: nextOffsetOut,
  // tty === 'APPROX' on items signals the search used the approximate-match
  // fallback rather than an exact name match.
  drugs: z
    .array(RxNormDrugOutputSchema)
    .describe('Matching RxNorm concepts, at most max_results, starting after `offset`. tty "APPROX" marks results of the approximate-match fallback, used when the name matched nothing exactly.'),
});

export const RxNormConceptOutputSchema = z.object({
  rxcui: z.string().describe('The RxCUI looked up.'),
  // An RxCUI that RxNorm does not have is an ANSWER, not an error (since
  // 1.16.0; the siblings already say so: rxnorm_search with total_count 0,
  // rxnorm_ingredients/classes/ndc with an empty list, atc_lookup with
  // found:false). found=false ⇒ every concept field below is null,
  // remapped_to is [] and related_groups is null.
  found: z.boolean().describe('false when RxNorm has no concept with this RxCUI (the lookup answered; the fields below are null)'),
  name: z.string().nullable().describe('RxNorm normalized name of the concept; null when found=false.'),
  synonym: z.string().nullable().describe('RxNorm synonym (may be empty); null when found=false.'),
  tty: z.string().nullable().describe('RxNorm term type (e.g. "IN" ingredient, "SCD" clinical drug, "SBD" branded drug); null when found=false.'),
  language: z.string().nullable().describe('Language of the concept name as RxNav reports it (e.g. "ENG"); null when found=false.'),
  suppress: z.string().nullable().describe('RxNorm suppress flag ("N" = not suppressed, the default when RxNav omits it); null when found=false.'),
  umlscui: z.string().nullable().describe('UMLS Concept Unique Identifier linked to the concept (empty when none); null when found=false.'),
  status: z.string().nullable().describe('RxNorm history status (e.g. "Active", "Remapped", "Obsolete"); "Active" when RxNav does not report one; null when found=false.'),
  remapped_to: z.array(z.string()).describe('RxCUIs a remapped concept was replaced by; empty otherwise.'),
  // Populated only when include_related=true; null when the caller didn't
  // ask for related concepts so the field's absence vs emptiness is
  // unambiguous.
  related_groups: z
    .array(
      z.object({
        tty: z.string(),
        concepts: z.array(RxNormDrugOutputSchema),
      }),
    )
    .nullable()
    .describe('Related concepts (ingredients, brands, dose forms) grouped by term type; null unless include_related=true.'),
});

export const RxNormIngredientsOutputSchema = z.object({
  rxcui: z.string().describe('The RxCUI as submitted.'),
  ingredients: z.array(
    z.object({
      rxcui: z.string(),
      name: z.string(),
      tty: z.string(),
      is_multiple: z.boolean(),
    }),
  ).describe('Ingredient concepts (term types IN and MIN) RxNav relates to the RxCUI; empty when none.'),
});

export const RxNormClassesOutputSchema = z.object({
  rxcui: z.string().describe('The RxCUI as submitted.'),
  classes: z.array(
    z.object({
      class_id: z.string(),
      class_name: z.string(),
      class_type: z.string(),
      source: z.string(),
    }),
  ).describe('Drug classes NLM RxClass links to the RxCUI (one entry per class and relationship); empty when none.'),
});

export const RxNormNDCOutputSchema = z.object({
  // 'ndcs_for_rxcui': rxcui populated, ndc null, ndcs = list.
  // 'rxcui_for_ndc':  ndc populated, rxcui = found ID or null, ndcs = [].
  query_mode: z
    .enum(['ndcs_for_rxcui', 'rxcui_for_ndc'])
    .describe('Which lookup ran: ndcs_for_rxcui (rxcui given, list its NDCs) or rxcui_for_ndc (ndc given, find its RxCUI).'),
  rxcui: z
    .string()
    .nullable()
    .describe('ndcs_for_rxcui: the RxCUI as submitted. rxcui_for_ndc: the RxCUI the NDC belongs to, or null when RxNorm has none for it.'),
  ndc: z.string().nullable().describe('rxcui_for_ndc: the NDC as submitted; null in ndcs_for_rxcui mode.'),
  ndcs: z
    .array(z.object({ ndc: z.string() }))
    .describe('ndcs_for_rxcui: NDC codes RxNorm lists for the RxCUI (empty when none); always empty in rxcui_for_ndc mode.'),
});

export type RxNormSearchOutput = z.infer<typeof RxNormSearchOutputSchema>;
export type RxNormConceptOutput = z.infer<typeof RxNormConceptOutputSchema>;
export type RxNormIngredientsOutput = z.infer<typeof RxNormIngredientsOutputSchema>;
export type RxNormClassesOutput = z.infer<typeof RxNormClassesOutputSchema>;
export type RxNormNDCOutput = z.infer<typeof RxNormNDCOutputSchema>;

// ============================================================================
// MeSH params
// ============================================================================

export const MeSHSearchParamsSchema = z.object({
  query: z.string().min(1).describe('Search term (e.g., "diabetes", "heart failure")'),
  match: z
    .enum(['exact', 'contains', 'startswith'])
    .optional()
    .default('contains')
    .describe('Match type: exact, contains, or startswith. Default: contains'),
  language: SupportedLanguageSchema.optional().default('en').describe(
    "Language code (default: en). MeSH is published by NLM in English; another language is returned only where the NLM record carries it (rare), otherwise English. Never machine-translated.",
  ),
  // The NLM lookup refuses limit > 50 with HTTP 400 ("must be less than or
  // equal to 50", measured 2026-12-02): 51-100 used to fail at the source.
  // The schema keeps 1-100 (narrowing it would break the declared surface);
  // the handler asks for at most MESH_SOURCE_LIMIT and SAYS so.
  max_results: maxResults(25).describe(
    `Maximum number of results (1-100). Default: 25. The NLM lookup returns at most 50: above 50, 50 are asked for and the answer says so.`,
  ),
}).strict();

/** The most descriptors the NLM /lookup/descriptor serves (HTTP 400 above). */
export const MESH_SOURCE_LIMIT = 50;

/** Shared shape for mesh_tree / mesh_qualifiers — those don't take a language. */
export const MeSHByIdParamsSchema = z.object({
  mesh_id: MeSHIdSchema.describe('MeSH Descriptor ID (e.g., D015242, D003920)'),
}).strict();

/** mesh_descriptor takes a language too; the client picks it among the labels the record carries (NLM ignores Accept-Language). */
export const MeSHDescriptorParamsSchema = z.object({
  mesh_id: MeSHIdSchema.describe('MeSH Descriptor ID (e.g., D015242, D003920)'),
  language: SupportedLanguageSchema.optional().default('en').describe(
    "Language code (default: en). MeSH is published by NLM in English; another language is returned only where the NLM record carries it (rare), otherwise English. Never machine-translated.",
  ),
}).strict();

// ============================================================================
// MeSH output schemas (structuredContent)
// ============================================================================

const MeSHTreeNumberOutputSchema = z.object({
  tree_number: z.string(),
  uri: z.string(),
});

const MeSHQualifierOutputSchema = z.object({
  id: z.string(),
  uri: z.string(),
  label: z.string(),
});

export const MeSHSearchOutputSchema = z.object({
  query: z.string().describe('The search term as submitted.'),
  match: z.enum(['exact', 'contains', 'startswith']).describe('Match type applied to descriptor labels.'),
  total_count: z.number().int().describe('Number of descriptors returned. The NLM lookup stops at max_results and has no offset, so this is not a count of all matches and there is no next page: when it equals max_results, narrow the query or use `match`.'),
  matched_via: z
    .enum(['descriptor_label', 'entry_term'])
    .describe('descriptor_label = the query matched descriptor labels; entry_term = no label matched, so the descriptors were reached through MeSH entry terms (synonyms such as "Heart Attack" for Myocardial Infarction).'),
  descriptors: z.array(
    z.object({
      id: z.string(),
      uri: z.string(),
      label: z.string(),
      matched_term: z.string().nullable().describe('The MeSH entry term that led to this descriptor; null when the label itself matched.'),
    }),
  ).describe('Matching MeSH descriptors, each with its ID (e.g. "D003920"), URI and label.'),
});

export const MeSHDescriptorOutputSchema = z.object({
  id: z.string().describe('MeSH descriptor ID (e.g. "D003920").'),
  uri: z.string().describe('NLM MeSH RDF URI of the descriptor.'),
  label: z.string().describe('Descriptor heading, in the requested language when the NLM record carries it, otherwise in English.'),
  label_language: z.string().describe('Language of `label`: the requested one when the NLM record has it, otherwise "en" (MeSH is published in English; untagged values are English).'),
  scope_note: z.string().describe("Scope note (definition) of the descriptor's preferred concept; empty when it has none."),
  tree_numbers: z.array(MeSHTreeNumberOutputSchema).describe('Tree numbers placing the descriptor in the MeSH hierarchy (e.g. "C18.452.394.750").'),
  concepts: z.array(
    z.object({
      uri: z.string(),
      label: z.string(),
      is_preferred: z.boolean(),
      terms: z.array(z.string()),
    }),
  ).describe('The preferred concept with its entry terms (synonyms); non-preferred concepts are not retrieved. Empty when the descriptor names no preferred concept.'),
  qualifiers: z.array(MeSHQualifierOutputSchema).describe('Allowable qualifiers (subheadings) for the descriptor.'),
});

export const MeSHTreeOutputSchema = z.object({
  mesh_id: z.string().describe('The MeSH descriptor ID as submitted.'),
  tree_numbers: z.array(MeSHTreeNumberOutputSchema).describe('Tree numbers placing the descriptor in the MeSH hierarchy; a descriptor can sit in several branches.'),
});

export const MeSHQualifiersOutputSchema = z.object({
  mesh_id: z.string().describe('The MeSH descriptor ID as submitted.'),
  qualifiers: z.array(MeSHQualifierOutputSchema).describe('Allowable qualifiers (subheadings) for the descriptor, each with its ID, URI and label.'),
});

export type MeSHSearchOutput = z.infer<typeof MeSHSearchOutputSchema>;
export type MeSHDescriptorOutput = z.infer<typeof MeSHDescriptorOutputSchema>;
export type MeSHTreeOutput = z.infer<typeof MeSHTreeOutputSchema>;
export type MeSHQualifiersOutput = z.infer<typeof MeSHQualifiersOutputSchema>;

// ============================================================================
// Crosswalk params
// ============================================================================

export const MapICD10ToICD11ParamsSchema = z.object({
  icd10_code: z
    .string()
    .min(1)
    .describe('ICD-10 code to query in the ICD-11 search index (e.g., E11, I21.0, J18.9)'),
}).strict();

export const FindEquivalentParamsSchema = z.object({
  term: z.string().min(1).describe('Medical term to search (e.g., "diabetes", "aspirin")'),
  source_terminology: TerminologyEnum
    .optional()
    .describe(
      'If set, this terminology is excluded from the search. Use this when the term came from this terminology and you want equivalents in the others. Combines with target_terminologies by subtraction (source is removed from the target list).',
    ),
  target_terminologies: z
    .array(TerminologyEnum)
    .optional()
    .describe('Limit the search to these terminologies. If omitted, all five are searched (ICD-11, LOINC, RxNorm, MeSH, ICF).'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe(
      'Maximum candidates returned PER terminology (1-10, default 5). This is a cap, not a page: the live fan-out has no stable cursor across five upstreams, so raise the limit instead of paging.',
    ),
}).strict();

// ============================================================================
// find_equivalent output schema (structuredContent)
//
// Shape note: per-terminology items are normalized to { code, title } so a
// consumer can iterate uniformly across results. The native identifier
// shape (LOINC_NUM vs conceptId vs rxcui vs MeSH ID) is collapsed into the
// generic "code" field. If an LLM/client needs the native shape, it should
// call the per-terminology search tool directly with the relevant code.
// ============================================================================

const FindEquivalentItemSchema = z.object({
  code: z.string(),
  title: z.string(),
  // Native entity URI when the terminology exposes one (ICD-11 foundation
  // URI, MeSH descriptor URI); null otherwise. ICD-11 license invariant:
  // codes and titles are always served with their URIs (§1.2.2–1.2.3).
  uri: z.string().nullable(),
  // D2 ranking (v1.7.0, additive): lexical similarity to the search term,
  // computed by THIS server (upstreams don't expose comparable scores).
  // 0-1, 3 decimals; see src/utils/lexical-score.ts for the formula. The
  // provenance block (next session) will mark these derived: true.
  match_score: z.number().min(0).max(1),
  // 24.5a (additive): the synonym the score came from, when it beat the title.
  matched_label: z
    .string()
    .nullable()
    .describe('The synonym published by the source (WHO matched synonym, LOINC related name, MeSH entry term) that produced match_score, when it scored higher than the title; null when the title did.'),
  // Global rank across ALL searched terminologies (1 = best match overall).
  // Ties break by terminology order (icd11, loinc, rxnorm, mesh, icf),
  // then by upstream result order — deterministic for identical responses.
  rank: z.number().int().min(1),
});

const FindEquivalentTerminologyResultSchema = z.object({
  found: z.boolean().describe('True when this terminology returned at least one candidate.'),
  // Populated when the upstream call failed (timeout, server error).
  error: z
    .string()
    .nullable()
    .describe('Failure message when the search in this terminology failed (timeout, server error); null when it answered.'),
  // Sorted by match_score descending (i.e. by global rank) since v1.7.0;
  // before that the order was whatever the upstream returned.
  items: z
    .array(FindEquivalentItemSchema)
    .describe('Candidates from this terminology, best first (by global rank), at most limit.'),
});

// Cross-terminology grouping (v1.7.0, additive): candidates from DIFFERENT
// terminologies whose normalized titles are lexically identical are grouped
// as likely representations of the same concept. Deliberately conservative:
// exact normalized-title equality only, no fuzzy clustering — a group is a
// strong signal, absence of a group is not evidence of non-equivalence.
const FindEquivalentGroupMemberSchema = z.object({
  terminology: TerminologyEnum,
  code: z.string(),
  title: z.string(),
  match_score: z.number().min(0).max(1),
});

const FindEquivalentGroupSchema = z.object({
  // The shared normalized title (lowercase, diacritics stripped) that
  // members matched on.
  normalized_title: z.string(),
  terminologies: z.array(TerminologyEnum),
  members: z.array(FindEquivalentGroupMemberSchema),
});

export const FindEquivalentOutputSchema = z.object({
  term: z.string().describe('The medical term as submitted.'),
  source_terminology: TerminologyEnum.nullable().describe('Terminology excluded from the search; null when none was given.'),
  searched_terminologies: z
    .array(TerminologyEnum)
    .describe('Terminologies actually searched: the targets minus source_terminology. Empty when nothing was left to search.'),
  // Each terminology key is present only if it was actually searched (i.e.
  // it's in searched_terminologies). Absent keys mean "not requested",
  // empty items+found:false means "searched, no hits".
  results: z.object({
    icd11: FindEquivalentTerminologyResultSchema.optional().describe('ICD-11 (WHO) candidates; present only when ICD-11 was searched.'),
    loinc: FindEquivalentTerminologyResultSchema.optional().describe('LOINC candidates; present only when LOINC was searched.'),
    rxnorm: FindEquivalentTerminologyResultSchema.optional().describe('RxNorm candidates; present only when RxNorm was searched.'),
    mesh: FindEquivalentTerminologyResultSchema.optional().describe('MeSH candidates; present only when MeSH was searched.'),
    icf: FindEquivalentTerminologyResultSchema.optional().describe('ICF (WHO functioning and disability) candidates; present only when ICF was searched.'),
  }).describe('Per-terminology results, keyed by terminology. A key is absent when that terminology was not searched; found=false with empty items and error null means searched, no hits.'),
  // Groups of lexically identical candidates across terminologies, sorted
  // by best member match_score. Empty when nothing groups.
  groups: z
    .array(FindEquivalentGroupSchema)
    .describe('Candidates from different terminologies whose normalized titles are identical, grouped as likely the same concept; best match_score first. Empty when nothing groups (not evidence of non-equivalence).'),
  // Self-description of the server-side ranking so consumers know the
  // scores are derived here, not upstream relevance.
  ranking: z.object({
    method: z.literal('lexical').describe('Ranking method: lexical similarity computed by this server.'),
    note: z.string().describe('How match_score and rank are computed.'),
  }).describe('Self-description of the ranking: match_score, rank and groups are computed by this server, not upstream relevance.'),
});

export type FindEquivalentOutput = z.infer<typeof FindEquivalentOutputSchema>;

// ============================================================================
// Crosswalk outputs
//
// `map_icd10_to_icd11` returns the real WHO transition-table entry (or null
// when the code isn't in the category-level table). The two guidance-only
// mappings (map_snomed_to_icd10, map_loinc_to_snomed) were retired with
// SNOMED CT in 2.0.0.
// ============================================================================

const ICD10SourceSchema = z.object({
  code: z.string(),
  title: z.string(),
  chapter: z.string(),
  depth: z.number().int(),
});

const ICD11MappingSchema = z.object({
  code: z.string(),
  title: z.string(),
  chapter: z.string(),
  foundationUri: z.string(),
  linearizationUri: z.string(),
  classKind: z.string(),
  depth: z.number().int(),
});

export const MapICD10ToICD11OutputSchema = z.object({
  query: z.string().describe('The ICD-10 code as submitted (raw, before normalization).'),
  found: z
    .boolean()
    .describe(
      'Whether the WHO ICD-10 → ICD-11 transition table maps the code: directly, or through its category for a subcategory the WHO defines only at block level (E11.9 → E11; the subcategory must exist in CID-10 V2008). icd10.code shows which code the WHO table mapped.',
    ),
  icd10: ICD10SourceSchema
    .nullable()
    .describe('ICD-10 entry the WHO table mapped: the code itself, or its category when the subcategory is listed only at block level (icd10.code differs from query then). Null when found=false.'),
  primary: ICD11MappingSchema
    .nullable()
    .describe('Primary 1:1 ICD-11 mapping. Null when found=false.'),
  alternatives: z
    .array(ICD11MappingSchema)
    .describe(
      'Additional ICD-11 candidates WHO documents for this ICD-10 code. Empty when the primary is the only documented mapping (or when found=false). 1,461 of the 11,243 indexed codes have non-empty alternatives.',
    ),
  source: z.object({
    publisher: z.string().describe('Authoritative publisher (e.g. "WHO").'),
    version: z
      .string()
      .describe('Transition table release identifier (e.g. "2025-01").'),
    release_date: z.string().describe('ISO date string for the release.'),
  }).describe('The bundled WHO ICD-10 → ICD-11 transition table release this answer comes from.'),
});

export type MapICD10ToICD11Output = z.infer<typeof MapICD10ToICD11OutputSchema>;

// ============================================================================
// validate_codes params + output
//
// Covers the wider terminology set including ICD-10, CID-10, and ATC, which
// the original TerminologyEnum (built around find_equivalent's search scope)
// doesn't include. Kept as a separate enum so expanding it here doesn't
// silently broaden find_equivalent's input acceptance.
// ============================================================================

export const ValidateCodesTerminologyEnum = z.enum([
  'icd11',
  'icd10',
  'loinc',
  'rxnorm',
  'mesh',
  'atc',
  'cid10',
  'icf',
]);

export type ValidateCodesTerminology = z.infer<typeof ValidateCodesTerminologyEnum>;

const ValidateCodesItemSchema = z.object({
  code: z.string().min(1).describe('The code to validate (raw, as it appears in your data).'),
  terminology: ValidateCodesTerminologyEnum.describe(
    'Which terminology this code belongs to. Required — auto-detection isn\'t supported because category-level codes like "A00" exist in both ICD-10 and CID-10.',
  ),
});

export const ValidateCodesParamsSchema = z.object({
  codes: z
    .array(ValidateCodesItemSchema)
    .min(1, 'At least one code is required.')
    .max(50, 'Maximum 50 codes per call (rate limits apply per upstream API).')
    .describe('List of code+terminology pairs to validate. Hard cap of 50 per call to keep total latency under ~10 s given upstream rate limits.'),
}).strict();

// FHIR Coding (Phase 24.1) — see src/utils/fhir-coding.ts for where each
// system URI was read. FHIR JSON forbids null: version/extension are omitted
// when unknown, never null.
export const FhirCodingSchema = z
  .object({
    system: z.string().describe('Canonical FHIR system URI of the terminology (e.g. http://loinc.org).'),
    version: z
      .string()
      .optional()
      .describe('Release this call read (ICD-11 release, CID-10 V2008). Omitted when the source does not state its release per answer (LOINC, RxNorm, MeSH, ATC via NLM services).'),
    code: z.string().describe('The code in FHIR form. ICD-11: the entity id (e.g. "257068234"), per the HL7 terminology guide; the short code travels in `extension`. CID-10: DataSUS undotted form ("A001").'),
    display: z.string().optional().describe('Official label from the source. Omitted when the source returned none.'),
    extension: z
      .array(
        z.object({
          url: z.string().describe('Extension URL. ICD-11: http://id.who.int/icd/schema/extension/classificationCode (provisional WHO URL).'),
          valueCode: z.string().describe('ICD-11 short classification code (e.g. "5A11").'),
        }),
      )
      .optional()
      .describe('ICD-11 only: the short classification code beside the entity id. Omitted for groupings without a short code and for other terminologies.'),
  })
  .describe('FHIR Coding for this code, ready to store in a FHIR resource.');

export type FhirCoding = z.infer<typeof FhirCodingSchema>;

const ValidateCodesResultSchema = z.object({
  code: z.string().describe('The code as submitted.'),
  terminology: ValidateCodesTerminologyEnum,
  valid: z
    .boolean()
    .describe('True when the upstream API or bundled dataset confirms the code exists.'),
  active: z
    .boolean()
    .nullable()
    .describe(
      'Whether the code is currently active. Null when the source terminology doesn\'t expose an explicit active/inactive distinction at the category level (e.g. CID-10, ATC).',
    ),
  title: z.string().nullable().describe('Official label/title for the code, when available.'),
  replaced_by: z
    .string()
    .nullable()
    .describe(
      'When the code has been superseded by another code, this holds the replacement. Populated today only for ICD-10 codes that have a primary ICD-11 mapping in the bundled WHO transition tables; null otherwise.',
    ),
  coding: FhirCodingSchema.nullable().describe(
    'FHIR Coding for the confirmed code (system, code, display, version where known). Null when the code was not confirmed (valid=false), so an unconfirmed code never reaches a FHIR resource.',
  ),
  source: z
    .string()
    .describe('Human-readable identifier of the data source used for validation (terminology + release/version where applicable).'),
  error: z
    .string()
    .nullable()
    .describe(
      'When the upstream call failed (timeout, server error, feature flag off), this holds the failure message. Distinct from valid=false: valid=false + error=null means "code not found"; valid=false + error set means "couldn\'t validate".',
    ),
});

export const ValidateCodesOutputSchema = z.object({
  total: z.number().int().describe('Number of codes submitted.'),
  valid_count: z.number().int().describe('How many were confirmed valid.'),
  invalid_count: z.number().int().describe('How many were not found.'),
  error_count: z
    .number()
    .int()
    .describe('How many couldn\'t be validated due to upstream/network errors.'),
  results: z.array(ValidateCodesResultSchema).describe('One entry per submitted code, in request order.'),
});

export type ValidateCodesOutput = z.infer<typeof ValidateCodesOutputSchema>;
export type ValidateCodesResult = z.infer<typeof ValidateCodesResultSchema>;

// ============================================================================
// match_value_set (PROGRESS.md 24.4) — "which code of THIS value set fits
// this field?". The caller brings the value set (a list of codes), so no
// licensed value-set content (VSAC/UMLS) is hosted here. Members are
// confirmed at their source first (validate_codes logic); terms are then
// ranked against the confirmed members only, with the harmonize_terms score.
// ============================================================================

export const MatchValueSetParamsSchema = z.object({
  terms: z
    .array(z.string().trim().min(1))
    .min(1, 'At least one term is required.')
    .max(50, 'Maximum 50 terms per call.')
    .describe('Free-text terms to place in the value set (e.g. the field contents of your data). Up to 50.'),
  value_set: z
    .array(ValidateCodesItemSchema)
    .min(1, 'The value set needs at least one code.')
    .max(100, 'Maximum 100 codes per value set (each is confirmed live at its source).')
    .describe('The allowed codes, as code+terminology pairs (any of the validate_codes terminologies, mixed if needed). Only these codes can be suggested. Up to 100; each is confirmed at its source before ranking.'),
  max_candidates: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .default(3)
    .describe('Ranked members returned per term (1-10, default 3).'),
}).strict();

const MatchValueSetCandidateSchema = z.object({
  code: z.string().describe('Value-set member code, as submitted.'),
  terminology: ValidateCodesTerminologyEnum,
  title: z.string().describe('Official title of the member, read at its source.'),
  match_score: z.number().min(0).max(1).describe('Lexical similarity between the term and the title (0-1), computed by this server.'),
  match_type: z.enum(['exact', 'strong', 'needs_review']).describe('exact = same words; strong = every term word in the title (or the matched synonym) and score >= 0.85; needs_review = anything else.'),
  matched_label: z
    .string()
    .nullable()
    .describe('The synonym published by the source (ICD-11/ICF inclusion or index term, LOINC related name, MeSH entry term) that produced match_score, when it scored higher than the title; null when the title did.'),
  coding: FhirCodingSchema.nullable().describe('FHIR Coding of the member (null only when the source gives no system for it).'),
});

export const MatchValueSetOutputSchema = z.object({
  value_set: z
    .object({
      submitted: z.number().int().describe('Codes in the value set as sent.'),
      confirmed: z.number().int().describe('Members confirmed at their source; only these are ranked.'),
      unconfirmed: z
        .array(
          z.object({
            code: z.string(),
            terminology: ValidateCodesTerminologyEnum,
            reason: z.enum(['not_found', 'error']).describe('not_found = the source says the code does not exist; error = it could not be checked.'),
            error: z.string().nullable().describe('The failure message when reason is error; null otherwise.'),
          }),
        )
        .describe('Members left out of the ranking, with why. Fix or drop them: an unconfirmed code is never suggested.'),
    })
    .describe('What happened to the value set before ranking.'),
  results: z
    .array(
      z.object({
        term: z.string().describe('The term as submitted.'),
        status: z.enum(['matched', 'no_candidates']).describe('no_candidates = no confirmed member shares a word with the term.'),
        best: MatchValueSetCandidateSchema.nullable().describe('The best member for this term; null when status is no_candidates.'),
        candidates: z.array(MatchValueSetCandidateSchema).describe('Ranked members (best first), at most max_candidates; members sharing no word with the term are left out.'),
      }),
    )
    .describe('One entry per term, in request order.'),
  counts: z
    .object({
      exact: z.number().int().describe('Terms whose best member is an exact match.'),
      strong: z.number().int().describe('Terms whose best member is a strong match.'),
      needs_review: z.number().int().describe('Terms whose best member needs review by a person.'),
      no_candidates: z.number().int().describe('Terms with no confirmed member sharing a word with them.'),
    })
    .describe('How many terms landed in each class (by their best member).'),
});

export type MatchValueSetOutput = z.infer<typeof MatchValueSetOutputSchema>;

// ============================================================================
// compose_functioning (PROGRESS.md 24.6) — one functional concept, four roles
// ============================================================================

export const ComposeFunctioningParamsSchema = z.object({
  term: z
    .string()
    .trim()
    .min(1)
    .describe('A functional concept in English (e.g. "walking speed", "climbing stairs", "using transportation").'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .default(3)
    .describe('Candidates returned per role (1-5, default 3).'),
}).strict();

const ComposeMatchSchema = {
  match_score: z.number().min(0).max(1).describe('Lexical similarity between the term and the title or a source-published synonym (0-1), computed by this server.'),
  match_type: z.enum(['exact', 'strong', 'needs_review']).describe('exact = same words; strong = every term word in the label and score >= 0.85; needs_review = anything else. A lexical candidate is a suggestion, never a confirmed equivalence.'),
  matched_label: z.string().nullable().describe('The synonym published by the source that produced match_score, when it scored higher than the title; null when the title did.'),
};

const ComposeICD11CounterpartSchema = z.object({
  code: z.string().nullable().describe('ICD-11 MMS code of the counterpart (chapter V, e.g. "VW13"); null if the entity has none.'),
  title: z.string(),
  uri: z.string().describe('ICD-11 MMS entity URI.'),
  link: z
    .enum(['same_entity', 'index_term'])
    .describe('How the WHO ties them: same_entity = the ICF category and this ICD-11 entity are the same WHO entity; index_term = this ICD-11 entity lists the ICF category among its index terms. Both are read from the WHO, not guessed.'),
  coding: FhirCodingSchema.nullable().describe('FHIR Coding of the ICD-11 counterpart.'),
});

const ComposeRoleSchema = <T extends z.ZodTypeAny>(item: T, what: string) =>
  z.object({
    error: z.string().nullable().describe(`Why this role could not be filled (the source failed); null when the search ran.`),
    items: z.array(item).describe(`${what}, best first. Empty when nothing shares a word with the term.`),
  });

export const ComposeFunctioningOutputSchema = z.object({
  term: z.string().describe('The functional concept as submitted.'),
  functioning: ComposeRoleSchema(
    z.object({
      code: z.string().describe('ICF category code (e.g. "d450").'),
      title: z.string(),
      component: ICFComponentSchema,
      uri: z.string().nullable().describe('ICF entity URI.'),
      ...ComposeMatchSchema,
      coding: FhirCodingSchema.nullable(),
      icd11_counterpart: ComposeICD11CounterpartSchema.nullable().describe('The ICD-11 entity the WHO ties to this ICF category (supplementary chapter V, "Generic functioning domains"); null when the WHO ties none.'),
    }),
    'ICF categories (the function or activity)',
  ).describe('Functioning role: ICF categories naming the function or activity.'),
  measures: ComposeRoleSchema(
    z.object({
      code: z.string().describe('LOINC code.'),
      title: z.string().describe('LOINC long common name.'),
      ...ComposeMatchSchema,
      coding: FhirCodingSchema.nullable(),
    }),
    'LOINC observations that measure it (retired codes dropped)',
  ).describe('Measure role: LOINC observations that measure the concept.'),
  conditions: ComposeRoleSchema(
    z.object({
      code: z.string().describe('ICD-11 MMS code.'),
      title: z.string(),
      uri: z.string().nullable(),
      ...ComposeMatchSchema,
      coding: FhirCodingSchema.nullable(),
    }),
    'ICD-11 conditions (chapters 01-26; chapter V and extension codes are left to icd11_counterpart)',
  ).describe('Condition role: ICD-11 conditions lexically matched to the concept.'),
  note: z.string().describe('How to read the roles: which links are WHO-given and which are lexical suggestions.'),
});

export type ComposeFunctioningOutput = z.infer<typeof ComposeFunctioningOutputSchema>;

// ============================================================================
// harmonize_terms (Phase 20.6) — free-text terms → ranked candidates
//
// The TERM-first companion of validate_codes (which is CODE-first). Shape
// follows the Scripps "harmonize free-text clinical terms" recipe: top
// candidates per term, a match_type per candidate, one provenance block per
// source. match_score/match_type are server-derived (src/utils/lexical-score.ts).
// ============================================================================

export const HARMONIZE_MAX_TERMS = 50;

export const HarmonizeDomainEnum = z
  .enum(['diagnosis', 'drug', 'lab'])
  .describe(
    'What the term names. diagnosis → ICD-11 (WHO); drug → RxNorm ingredient/product concepts plus ATC classes; lab → LOINC.',
  );

const HarmonizeTermItemSchema = z.object({
  term: z.string().trim().min(1).max(200).describe('Free-text term as it appears in your data (English), e.g. "type 2 diabetes", "metformin", "hemoglobin a1c".'),
  domain: HarmonizeDomainEnum,
}).strict();

export const HarmonizeTermsParamsSchema = z.object({
  terms: z
    .array(HarmonizeTermItemSchema)
    .min(1, 'At least one term is required.')
    .max(
      HARMONIZE_MAX_TERMS,
      `Maximum ${HARMONIZE_MAX_TERMS} terms per call (upstream rate limits). Split the list into batches of ${HARMONIZE_MAX_TERMS} and call once per batch.`,
    )
    .describe(`Terms to harmonize, each with its domain. Up to ${HARMONIZE_MAX_TERMS} per call; repeated term+domain pairs are looked up once.`),
  max_candidates: z
    .number()
    .int()
    .min(1)
    .max(5)
    .optional()
    .describe('Candidates kept per term, best first (1-5, default 3).'),
}).strict();

export const HarmonizeMatchTypeEnum = z
  .enum(['exact', 'strong', 'needs_review'])
  .describe(
    'Computed by this server from the lexical score: exact = title equals the term after normalization; strong = every term word is in the title (or the matched synonym) and match_score >= 0.85; needs_review = anything else.',
  );

const HarmonizeCandidateSchema = z.object({
  code: z.string().describe('Code in the target terminology (ICD-11 code, RxCUI, or LOINC number).'),
  title: z.string(),
  // ICD-11 license invariant: codes and titles travel with their URIs.
  uri: z.string().nullable().describe('Entity URI when the terminology exposes one (ICD-11); null otherwise.'),
  match_score: z.number().min(0).max(1).describe('Lexical similarity to the term, 0-1 (same formula as find_equivalent), against the title or the best synonym the source matched.'),
  match_type: HarmonizeMatchTypeEnum,
  matched_label: z
    .string()
    .nullable()
    .describe('The synonym that produced the score when it beat the title (ICD-11 only, e.g. "hypertension NOS" for BA00.Z); null when the title scored best.'),
  coding: FhirCodingSchema.nullable().describe(
    'FHIR Coding for this candidate as the source returned it. A candidate is not a confirmed match: store it only after review when match_type is needs_review. Null for an ICD-11 candidate without an entity URI.',
  ),
});

const HarmonizeATCSchema = z.object({
  atc_code: z.string(),
  atc_name: z.string(),
});

const HarmonizeResultSchema = z.object({
  index: z.number().int().min(0).describe('Position of the term in the request (0-based).'),
  term: z.string(),
  domain: HarmonizeDomainEnum,
  terminology: z.enum(['icd11', 'rxnorm', 'loinc']).describe('Terminology searched for this domain.'),
  status: z
    .enum(['matched', 'no_candidates', 'error'])
    .describe('matched = at least one candidate; no_candidates = the source answered with nothing; error = the lookup failed (see error).'),
  match_type: HarmonizeMatchTypeEnum.nullable().describe('match_type of the best candidate; null when there is none.'),
  candidates: z.array(HarmonizeCandidateSchema).describe('Best first (match_score descending, then upstream order).'),
  atc: z
    .array(HarmonizeATCSchema)
    .nullable()
    .describe('Drug terms only: ATC classes NLM RxClass files under the active ingredient of the best candidate (the combination for a combination product; empty when none or when the term has no candidate); null for other domains or when the ATC lookup failed.'),
  error: z.string().nullable(),
});

export const HarmonizeTermsOutputSchema = z.object({
  total: z.number().int().describe('Terms submitted.'),
  unique_lookups: z.number().int().describe('Distinct term+domain pairs actually looked up.'),
  counts: z.object({
    exact: z.number().int().describe('Terms whose best candidate is an exact match.'),
    strong: z.number().int().describe('Terms whose best candidate is a strong match.'),
    needs_review: z.number().int().describe('Terms whose best candidate needs review.'),
    no_candidates: z.number().int().describe('Terms the source answered with no candidates.'),
    error: z.number().int().describe('Terms whose lookup failed.'),
  }).describe('Submitted terms tallied by outcome (best-candidate match_type, no candidates, or error); the five counts add up to total.'),
  results: z.array(HarmonizeResultSchema).describe('One entry per submitted term, in request order.'),
  // Same self-description as find_equivalent: match_score and match_type are
  // computed here, not upstream relevance (the concise provenance block does
  // not carry `derived`, so the method travels in the payload).
  ranking: z.object({
    method: z.literal('lexical').describe('Ranking method: lexical similarity computed by this server.'),
    note: z.string().describe('How match_score and match_type are computed.'),
  }).describe('Self-description of the ranking: match_score and match_type are computed by this server, not upstream relevance.'),
});

export type HarmonizeTermsOutput = z.infer<typeof HarmonizeTermsOutputSchema>;
export type HarmonizeResult = z.infer<typeof HarmonizeResultSchema>;
export type HarmonizeDomain = z.infer<typeof HarmonizeDomainEnum>;

// ============================================================================
// terminology_versions + terminology_diff params + outputs
// ============================================================================

// The versioning tools describe the eight terminologies they have a version
// record for. The enum is their own (not ValidateCodesTerminologyEnum): a
// value enters here only together with its version record. `icf` entered in
// 4.0.0 (PROGRESS.md 24.3c) — widening an output enum is a breaking change.
const VersioningTerminologyEnum = z.enum(['icd11', 'icd10', 'loinc', 'rxnorm', 'mesh', 'atc', 'cid10', 'icf']);
export type VersioningTerminology = z.infer<typeof VersioningTerminologyEnum>;

export const TerminologyVersionsParamsSchema = z.object({
  terminology: VersioningTerminologyEnum
    .optional()
    .describe('Filter to a single terminology. Omit to return all 8.'),
}).strict();

const TerminologyVersionEntrySchema = z.object({
  code: VersioningTerminologyEnum,
  name: z.string(),
  full_name: z.string(),
  publisher: z.string(),
  current_version: z.string(),
  release_date: z.string(),
  source_url: z.string(),
  changelog_url: z.string().nullable(),
  update_cadence: z.string(),
  bundled_in_server: z.boolean(),
  notes: z.string().nullable(),
});

export const TerminologyVersionsOutputSchema = z.object({
  generated: z.string().describe('Date this snapshot was generated.'),
  total: z.number().int().describe('Number of terminologies listed.'),
  terminologies: z
    .array(TerminologyVersionEntrySchema)
    .describe('Release this server queries for each terminology (all 8, or the one requested): publisher, current version, release date, update cadence, source and changelog links, and whether the data is bundled in the server.'),
});

export type TerminologyVersionsOutput = z.infer<typeof TerminologyVersionsOutputSchema>;

export const TerminologyDiffParamsSchema = z.object({
  terminology: VersioningTerminologyEnum
    .describe('Which terminology to report on.'),
  from_version: z
    .string()
    .optional()
    .describe('Version you have data from. Optional; behavior depends on terminology.'),
  to_version: z
    .string()
    .optional()
    .describe('Version you want to compare to. Optional.'),
}).strict();

const CrossRevisionSummarySchema = z.object({
  icd10_categories_total: z.number().int(),
  one_to_one_mappings: z.number().int(),
  one_to_many_splits: z.number().int(),
  avg_alternatives_when_split: z.number(),
});

export const TerminologyDiffOutputSchema = z.object({
  terminology: VersioningTerminologyEnum.describe('The terminology reported on, as submitted.'),
  from_version: z
    .string()
    .nullable()
    .describe('The from_version requested (for icd10, the bundled ICD-10 release when not given); null when not given.'),
  to_version: z.string().nullable().describe('The to_version requested; null when not given.'),
  diff_available: z
    .boolean()
    .describe(
      'True when this server has the data to compute a real diff for the requested terminology. False = guidance-only response.',
    ),
  message: z.string().describe('Explanation of the answer: what was computed, or why no diff is available and where to look instead.'),
  changelog_url: z.string().nullable().describe("Publisher's official changelog for the terminology; null when none is known."),
  bundled_versions: z
    .array(z.string())
    .describe('Versions of this terminology bundled in the server; empty when the server queries the live upstream.'),
  cross_revision_summary: CrossRevisionSummarySchema
    .nullable()
    .describe(
      'Populated only for terminology="icd10" today — the bundled WHO ICD-10 → ICD-11 transition tables let us surface a real structural diff between the two WHO revisions.',
    ),
});

export type TerminologyDiffOutput = z.infer<typeof TerminologyDiffOutputSchema>;

// ============================================================================
// ATC params (Anatomical Therapeutic Chemical, served via NLM RxClass)
// ============================================================================

// ATC has 5 levels: anatomical (1 letter) → therapeutic (3 chars) →
// pharmacological (4 chars) → chemical (5 chars) → substance (7 chars).
// Examples: "A", "A10", "A10B", "A10BA", "A10BA02".
const ATCCodeSchema = z
  .string()
  .regex(
    /^[A-V](\d{2}([A-Z]([A-Z](\d{2})?)?)?)?$/,
    'Invalid ATC code; expected formats: A, A10, A10B, A10BA, or A10BA02',
  );

export const ATCClassifyParamsSchema = z.object({
  drug_name: z
    .string()
    .min(1)
    .describe('Drug name to classify (brand or generic, e.g., "metformin")'),
}).strict();

export const ATCByCodeParamsSchema = z.object({
  atc_code: ATCCodeSchema.describe(
    'ATC code at level 1-4 (1-5 chars). Substance-level codes (7 chars, e.g., A10BA02) are not exposed by this endpoint — use atc_classify with the drug name instead.',
  ),
}).strict();

export const ATCMembersParamsSchema = z.object({
  atc_code: ATCCodeSchema.describe(
    'ATC code at any level. Higher levels (1-4) return all member substances; level 5 returns the single substance.',
  ),
}).strict();

// ============================================================================
// ATC output schemas (structuredContent)
// ============================================================================

const ATCClassEntrySchema = z.object({
  atc_code: z.string(),
  atc_name: z.string(),
  atc_level_type: z.string(),
});

export const ATCClassifyOutputSchema = z.object({
  drug_name: z.string().describe('The drug name as submitted.'),
  matches: z.array(
    z.object({
      rxcui: z.string(),
      drug_name: z.string(),
      tty: z.string(),
      atc_code: z.string(),
      atc_name: z.string(),
      atc_level_type: z.string(),
    }),
  ).describe('ATC classes NLM RxClass assigns to the drug, one entry per RxNorm concept and ATC class pair; empty when the drug is unknown or has no ATC mapping.'),
});

export const ATCLookupOutputSchema = z.object({
  atc_code: z.string().describe('The ATC code as submitted.'),
  found: z.boolean().describe('Whether RxClass knows the code at level 1-4; false for unknown and for 7-character substance codes.'),
  // Populated when found=true. Null when the code is unknown or
  // substance-level (RxClass byId doesn't expose the 7-char codes).
  details: ATCClassEntrySchema.nullable().describe('The ATC class (code, name, level type); null when found=false.'),
});

export const ATCMembersOutputSchema = z.object({
  atc_code: z.string().describe('The ATC code as submitted.'),
  members: z.array(
    z.object({
      rxcui: z.string(),
      name: z.string(),
      tty: z.string(),
      // The substance-level (7-char) ATC code RxClass attaches per drug.
      // When the queried class is at level 5, this matches atc_code.
      source_atc_code: z.string(),
    }),
  ).describe('RxNorm drug concepts in the ATC class (all member substances for levels 1-4); empty when the code is unknown or has no RxNorm-mapped members.'),
});

export type ATCClassifyOutput = z.infer<typeof ATCClassifyOutputSchema>;
export type ATCLookupOutput = z.infer<typeof ATCLookupOutputSchema>;
export type ATCMembersOutput = z.infer<typeof ATCMembersOutputSchema>;

// ============================================================================
// CID-10 params (Brazilian translation of ICD-10, DataSUS V2008)
// ============================================================================

// CID-10 codes use two display conventions:
//   - 3-char categories: A00, B99, R09
//   - 4-char subcategories: A001, A009, R092 (no dot, as stored in DataSUS CSV)
//   - With dot for display: A00.1, A00.9, R09.2
// We accept both 4-char (A001) and dotted (A00.1) forms in inputs.
const CID10CodeSchema = z
  .string()
  .regex(
    /^[A-Z]\d{2}(\.?\d)?$/i,
    'Invalid CID-10 code; expected formats: A00, A001, or A00.1',
  );

export const CID10SearchParamsSchema = z.object({
  query: z
    .string()
    .min(2)
    .describe('Search terms in Portuguese, AND between words (e.g., "diabetes", "infarto", "câncer de mama"); accents ignored, everyday words resolved to CID-10 wording'),
  level: z
    .enum(['categories', 'subcategories', 'all'])
    .optional()
    .default('all')
    .describe(
      'Restrict search to 3-char categories, 4-char subcategories, or both. Default: all',
    ),
  max_results: maxResults(25),
  offset: offsetParam(),
  within: withinSchema(
    'Only search these branches of CID-10 (up to 10): a chapter number ("5" = F00-F99), a range of categories ("F30-F39"; both ends must exist) or a category / subcategory code ("F32", "F32.1" — a category keeps its subcategories). A branch that does not exist is an error, never a silent unbounded search.',
  ),
}).strict();

export const CID10LookupParamsSchema = z.object({
  code: CID10CodeSchema.describe(
    'CID-10 code (e.g., "A00", "A00.1", "A001", "I21"). Dotted and undotted forms both accepted.',
  ),
}).strict();

// ============================================================================
// CID-10 output schemas (structuredContent)
// ============================================================================

const CID10ChapterEntrySchema = z.object({
  num: z.number().int(),
  code_start: z.string(),
  code_end: z.string(),
  title: z.string(),
  title_short: z.string(),
});

const CID10GroupEntrySchema = z.object({
  code_start: z.string(),
  code_end: z.string(),
  title: z.string(),
  title_short: z.string(),
});

// Categories (3-char) and subcategories (4-char) share these fields.
// Subcategories add `display` (dotted form) and gender/cause-of-death
// restriction flags.
const CID10HitSchema = z.object({
  level: z.enum(['category', 'subcategory']),
  code: z.string(),
  // Dotted display form. For 3-char categories this equals `code`; for
  // 4-char subcategories it's like "A00.1".
  display: z.string(),
  classif: z.string(),
  title: z.string(),
  title_short: z.string(),
  refer: z.string(),
  excluidos: z.string(),
  // Only meaningful for subcategories. Categories return empty strings.
  restr_sexo: z.string(),
  causa_obito: z.string(),
  // Chapter and group containing this code. Useful for hierarchical
  // navigation without an extra lookup.
  chapter_num: z.number().int().nullable(),
  group_range: z.string().nullable(),
});

export const CID10SearchOutputSchema = z.object({
  query: z.string().describe('The search terms as submitted.'),
  level: z.enum(['categories', 'subcategories', 'all']).describe('Code level searched: 3-char categories, 4-char subcategories, or all.'),
  within: z.array(WithinBranchSchema).describe('The branches that bounded the search, resolved in the bundled dataset (uri is always null); empty when the search was unbounded.'),
  total_count: z.number().int().describe('Number of CID-10 codes matching the query, before the max_results cap.'),
  shown_count: z.number().int().describe('Number of codes returned in hits (at most max_results).'),
  offset: offsetOut,
  next_offset: nextOffsetOut,
  hits: z.array(CID10HitSchema).describe('Matching CID-10 V2008 codes with their Portuguese titles, chapter and group.'),
  // Present only when a query word was translated to the CID-10's own wording
  // ("câncer" → "neoplasia maligna"); says which (src/clients/cid10-vocabulary.ts).
  vocabulary_notes: z
    .array(z.string())
    .optional()
    .describe("Present only when a query word was translated to the CID-10's own wording (e.g. \"câncer\" → \"neoplasia maligna\"); says which."),
});

export const CID10LookupOutputSchema = z.object({
  code: z.string().describe('The CID-10 code as submitted.'),
  found: z.boolean().describe('Whether the code exists in CID-10 V2008.'),
  // Populated when found=true; null otherwise.
  hit: CID10HitSchema.nullable().describe('The CID-10 entry (Portuguese title, chapter, group, restrictions); null when found=false.'),
});

export const CID10ChaptersOutputSchema = z.object({
  chapters: z.array(CID10ChapterEntrySchema).describe('The 22 chapters of CID-10 V2008, each with its number, code range and Portuguese title.'),
});

export const CID10ChapterDetailOutputSchema = z.object({
  num: z.number().int().describe('The chapter number as submitted.'),
  found: z.boolean().describe('Whether the chapter exists in CID-10 V2008.'),
  chapter: CID10ChapterEntrySchema.nullable().describe('The chapter (number, code range, Portuguese title); null when found=false.'),
  groups: z.array(CID10GroupEntrySchema).describe('Groups (code-range blocks) of the chapter, each with its range and Portuguese title; empty when found=false.'),
});

export const CID10ChapterParamsSchema = z.object({
  num: z
    .number()
    .int()
    .min(1)
    .max(22)
    .describe('Chapter number (1-22). CID-10 V2008 has 22 chapters.'),
}).strict();

export type CID10SearchOutput = z.infer<typeof CID10SearchOutputSchema>;
export type CID10LookupOutput = z.infer<typeof CID10LookupOutputSchema>;
export type CID10ChaptersOutput = z.infer<typeof CID10ChaptersOutputSchema>;
export type CID10ChapterDetailOutput = z.infer<typeof CID10ChapterDetailOutputSchema>;

// ============================================================================
// Runtime types used by clients (kept here because who-client and the OAuth
// flow consume them)
// ============================================================================

export interface OAuthTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

// ============================================================================
// Errors
// ============================================================================

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode?: number,
    public readonly details?: unknown,
    /**
     * `cause` = the `HttpError` the client translated (whose own `cause` is
     * the `@sbissoli/mcp-upstream` error): the live contract test reads the
     * origin's `kind` through this chain to tell "the source is down" from
     * "the source changed" (piece 4 of `mcp:fonte-indisponivel-nao-e-deriva`).
     */
    options?: { cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ApiError';
  }

  /**
   * Telemetry class decided by the error's TYPE, not its phrase (see
   * `CLASSE_DO_ERRO` in call-shape.ts). Measured on 2026-09-30: through the
   * phrase, network, abort, 429 ("Rate limit exceeded"), 403 and 5xx with an
   * HTML body (whose text replaces the status in `extractErrorMessage`) all
   * landed in `outro`. Only what is unambiguously the source's is declared;
   * `undefined` leaves the phrase in charge — a 400 here was never measured
   * as the caller's fault or the source's, and `AUTH_CONFIG_ERROR` is the
   * operator's configuration.
   */
  get classe(): 'nao_encontrado' | 'fonte' | undefined {
    switch (this.code) {
      case 'NOT_FOUND':
        return 'nao_encontrado';
      case 'RATE_LIMIT':
      case 'AUTH_EXPIRED':
        return 'fonte';
      case 'API_ERROR': {
        const s = this.statusCode;
        // No status = nothing came back (timeout, network, abort).
        return s === undefined || s >= 500 || s === 403 ? 'fonte' : undefined;
      }
      default:
        return undefined;
    }
  }
}
