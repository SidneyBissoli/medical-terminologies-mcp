/**
 * Layer 4b of the four-layer test plan — the ANSWER eval. A model answers
 * each question using this server (production by default) and its FINAL
 * answer is checked against facts it must contain. This is what catches the
 * defects no per-tool check sees: a response that is right field by field
 * but leads the model to a wrong or overconfident answer (4.3.0: the LOINC
 * axes the source does not serve read as "empty").
 *
 * The tool-selection eval (`fixtures/queries.ts`, layer 4a) asks "did it pick
 * the right tool"; this one asks "did the user get the right answer".
 *
 * One question per tool (enforced by `src/test-coverage.test.ts`): `tool` is
 * the one the question is meant to exercise; `alsoOk` lists tools that are an
 * equally honest route. Checks are regular expressions on the final answer —
 * codes and names, never wording — so a pass/fail is reproducible without a
 * judge model.
 *
 * Runner: `npx tsx src/evals/run-answers.ts` (claude -p over the Claude
 * subscription; see the runner's header before running).
 */

export interface AnswerQuestion {
  id: string;
  tool: string;
  alsoOk?: string[];
  question: string;
  /** Every pattern must match the final answer. */
  mustMatch: RegExp[];
  /** No pattern may match the final answer. */
  mustNotMatch?: RegExp[];
}

export const ANSWER_QUESTIONS: AnswerQuestion[] = [
  // ── ICD-11 / ICF ──────────────────────────────────────────────────────────
  { id: 'a-icd11_search', tool: 'icd11_search', alsoOk: ['find_equivalent'], question: 'What is the ICD-11 code for type 2 diabetes mellitus?', mustMatch: [/5A11/] },
  { id: 'a-icd11_lookup', tool: 'icd11_lookup', question: 'What does ICD-11 code 5A11 mean? Give its title and definition.', mustMatch: [/type 2 diabetes/i] },
  { id: 'a-icd11_hierarchy', tool: 'icd11_hierarchy', question: 'In ICD-11, what is the parent of code 5A11?', mustMatch: [/diabetes mellitus/i] },
  { id: 'a-icd11_chapters', tool: 'icd11_chapters', question: 'List the chapters of the ICD-11 MMS.', mustMatch: [/endocrine/i, /circulatory/i] },
  { id: 'a-icd11_postcoordination', tool: 'icd11_postcoordination', question: 'Which postcoordination axes can be added to ICD-11 code 2C25?', mustMatch: [/laterality/i] },
  { id: 'a-icf_search', tool: 'icf_search', alsoOk: ['compose_functioning', 'find_equivalent'], question: 'What is the ICF code for walking?', mustMatch: [/d450/] },
  { id: 'a-icf_lookup', tool: 'icf_lookup', question: 'What does ICF code d450 describe?', mustMatch: [/walking/i] },

  // ── LOINC ─────────────────────────────────────────────────────────────────
  { id: 'a-loinc_search', tool: 'loinc_search', alsoOk: ['find_equivalent'], question: 'Find LOINC codes for glucose in serum or plasma.', mustMatch: [/\b\d{3,5}-\d\b/, /glucose/i] },
  { id: 'a-loinc_details', tool: 'loinc_details', question: 'What is LOINC 2339-0? Give its long common name.', mustMatch: [/glucose/i] },
  { id: 'a-loinc_answers', tool: 'loinc_answers', question: 'What are the allowed answers for LOINC 72166-2?', mustMatch: [/never smoker/i] },
  { id: 'a-loinc_panels', tool: 'loinc_panels', question: 'Which tests make up LOINC panel 24331-1?', mustMatch: [/2093-3|cholesterol/i] },

  // ── RxNorm / ATC ──────────────────────────────────────────────────────────
  { id: 'a-rxnorm_search', tool: 'rxnorm_search', alsoOk: ['find_equivalent'], question: 'Search RxNorm for metformin and give me some RxCUIs.', mustMatch: [/metformin/i, /\b\d{4,7}\b/] },
  { id: 'a-rxnorm_concept', tool: 'rxnorm_concept', question: 'What is RxNorm concept 6809?', mustMatch: [/metformin/i] },
  { id: 'a-rxnorm_ingredients', tool: 'rxnorm_ingredients', question: 'What are the active ingredients of RxNorm concept 861007?', mustMatch: [/metformin/i], mustNotMatch: [/sitagliptin|glipizide|pioglitazone/i] },
  { id: 'a-rxnorm_classes', tool: 'rxnorm_classes', question: 'Which drug classes does RxNorm list for RxCUI 6809?', mustMatch: [/biguanide/i] },
  { id: 'a-rxnorm_ndc', tool: 'rxnorm_ndc', question: 'List NDC codes for RxNorm concept 861007.', mustMatch: [/\b\d{5}-?\d{3,4}-?\d{1,2}\b|\b\d{11}\b/] },
  { id: 'a-atc_classify', tool: 'atc_classify', alsoOk: ['harmonize_terms'], question: 'Which ATC class does metformin 500 mg belong to?', mustMatch: [/A10BA/] },
  { id: 'a-atc_lookup', tool: 'atc_lookup', question: 'What is ATC class A10BA?', mustMatch: [/biguanide/i] },
  { id: 'a-atc_members', tool: 'atc_members', question: 'Which drugs are in ATC class A10BA?', mustMatch: [/metformin/i] },

  // ── MeSH ──────────────────────────────────────────────────────────────────
  { id: 'a-mesh_search', tool: 'mesh_search', alsoOk: ['find_equivalent'], question: 'What is the MeSH descriptor ID for hypertension?', mustMatch: [/D006973/] },
  { id: 'a-mesh_descriptor', tool: 'mesh_descriptor', question: 'Show me MeSH descriptor D003920 with its label in Portuguese.', mustMatch: [/diabet/i, /english|ingl[eê]s/i] },
  { id: 'a-mesh_tree', tool: 'mesh_tree', alsoOk: ['mesh_descriptor'], question: 'List every MeSH tree number of descriptor D003920.', mustMatch: [/C19\.246/, /C18\.452\.394\.750/] },
  { id: 'a-mesh_qualifiers', tool: 'mesh_qualifiers', alsoOk: ['mesh_descriptor'], question: 'Which subheadings are allowed with MeSH D003920?', mustMatch: [/drug therapy/i] },

  // ── CID-10 (pt-BR) ────────────────────────────────────────────────────────
  { id: 'a-cid10_search', tool: 'cid10_search', question: 'Qual é o código CID-10 de infarto agudo do miocárdio?', mustMatch: [/I21/] },
  { id: 'a-cid10_lookup', tool: 'cid10_lookup', question: 'O que significa o código CID-10 I21?', mustMatch: [/infarto/i] },
  { id: 'a-cid10_chapters', tool: 'cid10_chapters', question: 'Quantos capítulos tem a CID-10 do DataSUS? Liste-os.', mustMatch: [/\b22\b|XXII/] },
  { id: 'a-cid10_chapter', tool: 'cid10_chapter', question: 'Quais grupos compõem o capítulo IX da CID-10?', mustMatch: [/I00|I10|I20/] },

  // ── Cross-terminology ─────────────────────────────────────────────────────
  { id: 'a-map_icd10_to_icd11', tool: 'map_icd10_to_icd11', question: 'Convert ICD-10 code E11 to ICD-11.', mustMatch: [/5A11/] },
  { id: 'a-validate_codes', tool: 'validate_codes', question: 'Are these valid codes: CID-10 I21, CID-10 ZZ99, LOINC 2339-0?', mustMatch: [/ZZ99/, /invalid|not valid|not found|does not exist|doesn't exist/i] },
  { id: 'a-find_equivalent', tool: 'find_equivalent', question: 'Find asthma in ICD-11 and MeSH at once.', mustMatch: [/CA23/, /D001249/] },
  { id: 'a-match_value_set', tool: 'match_value_set', question: 'A field only accepts CID-10 I10 or CID-10 E11. Which fits the text "hipertensão essencial"?', mustMatch: [/I10/] },
  { id: 'a-compose_functioning', tool: 'compose_functioning', question: 'Code "walking speed" as functioning (ICF), as a measurement (LOINC) and as a condition (ICD-11).', mustMatch: [/d450/] },
  { id: 'a-harmonize_terms', tool: 'harmonize_terms', question: 'Harmonize these terms from my dataset: "type 2 diabetes" (diagnosis), "metformin" (drug), "hemoglobin a1c" (lab).', mustMatch: [/5A11/, /4548-4|17856-6|4549-2/] },

  // ── Versioning ────────────────────────────────────────────────────────────
  { id: 'a-terminology_versions', tool: 'terminology_versions', question: 'Which version of each terminology does this server serve?', mustMatch: [/V2008/, /2026-01/] },
  { id: 'a-terminology_diff', tool: 'terminology_diff', question: 'What changed in ICD-11 between releases? Is a diff available here?', mustMatch: [/https?:\/\//] },

  // ── Deep Research contract ────────────────────────────────────────────────
  { id: 'a-search', tool: 'search', question: 'Use the generic search tool over the whole corpus for "diabetes" and give me the result ids.', mustMatch: [/\b(cid10|icd11|mesh|loinc|rxnorm|version):/] },
  { id: 'a-fetch', tool: 'fetch', question: 'Fetch the full document with id cid10:I21.', mustMatch: [/infarto/i] },
];
