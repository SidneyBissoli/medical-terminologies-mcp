/**
 * One content-checked case per tool — the single table behind three of the
 * four test layers (owner's decision 2026-11-29, after the 4.3.x sweep found
 * four defects that never raised an error):
 *
 *  - layer 1, coverage guard (`src/test-coverage.test.ts`): every tool in the
 *    registry has a case here, a recorded replay and an eval fixture;
 *  - layer 2, live (`src/integration/tools-live.integration.test.ts`): each
 *    case runs against the real sources on the weekly integration cron —
 *    red there and green in replay = the SOURCE changed;
 *  - layer 3, replay (`src/tools/tool-replay.test.ts`): each case runs inside
 *    `npm test` against the source's own recorded answer
 *    (`src/__fixtures__/tools/<id>.json`, written by
 *    `scripts/record-tool-fixtures.ts`) — red there = OUR code regressed.
 *
 * A `check` asserts on CONTENT a reader would rely on (the code, the class,
 * the absence of a wrong answer), never just "no isError": the defects this
 * table exists for (an empty ATC class, a combination drug listed as an
 * ingredient, an invented "Active") all came back without an error. Pick
 * facts that are stable in the source (a code, a well-known member), so a
 * red live run means something changed that matters.
 *
 * Checks use `node:assert/strict` (not vitest's `expect`) so the recorder
 * script and the answer eval can import this table outside vitest.
 */

import assert from 'node:assert/strict';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface ToolCase {
  /** Unique; also the replay fixture's file name. */
  id: string;
  tool: string;
  args: Record<string, unknown>;
  /** Sources the case reaches; `who` needs WHO_CLIENT_ID/SECRET. Empty = bundled data. */
  sources: Array<'who' | 'rxnav' | 'clinicaltables' | 'mesh'>;
  /** What the check protects, in one line (shown in the test name). */
  protects: string;
  check: (structured: Json, text: string) => void;
}

const has = <T>(xs: T[] | undefined, pred: (x: T) => boolean, what: string): void => {
  assert.ok(Array.isArray(xs), `${what}: expected an array`);
  assert.ok(xs.some(pred), `${what}: no element matched`);
};

export const TOOL_CASES: ToolCase[] = [
  // ── ICD-11 / ICF (WHO) ────────────────────────────────────────────────────
  {
    id: 'icd11_search-type2-diabetes',
    tool: 'icd11_search',
    args: { query: 'type 2 diabetes', max_results: 5 },
    sources: ['who'],
    protects: 'type 2 diabetes resolves to 5A11',
    check: (s) => has(s.entities, (e: Json) => e.code === '5A11', 'entities'),
  },
  {
    id: 'icd11_lookup-5A11',
    tool: 'icd11_lookup',
    args: { code: '5A11' },
    sources: ['who'],
    protects: '5A11 is type 2 diabetes mellitus',
    check: (s) => {
      assert.equal(s.code, '5A11');
      assert.match(s.title, /type 2 diabetes/i);
    },
  },
  {
    id: 'icd11_hierarchy-5A11-parents',
    tool: 'icd11_hierarchy',
    args: { code: '5A11', direction: 'parents' },
    sources: ['who'],
    protects: '5A11 sits under the diabetes mellitus block',
    check: (s) => has(s.entities, (e: Json) => /diabetes mellitus/i.test(e.title ?? ''), 'parents'),
  },
  {
    id: 'icd11_chapters',
    tool: 'icd11_chapters',
    args: {},
    sources: ['who'],
    protects: 'the MMS lists its chapters, endocrine among them',
    check: (s) => {
      assert.ok(s.chapters.length >= 26, `only ${s.chapters.length} chapters`);
      has(s.chapters, (c: Json) => /endocrine/i.test(c.title ?? ''), 'chapters');
    },
  },
  {
    id: 'icd11_postcoordination-2C25',
    tool: 'icd11_postcoordination',
    args: { code: '2C25' },
    sources: ['who'],
    protects: 'lung cancer offers postcoordination axes (laterality among them)',
    check: (s) => {
      assert.ok(s.axes.length > 0, 'no axes');
      assert.match(JSON.stringify(s.axes), /laterality/i);
    },
  },
  {
    id: 'icf_search-walking',
    tool: 'icf_search',
    args: { query: 'walking', max_results: 5 },
    sources: ['who'],
    protects: 'walking resolves to ICF d450',
    check: (s) => has(s.entities, (e: Json) => e.code === 'd450', 'entities'),
  },
  {
    id: 'icf_lookup-d450',
    tool: 'icf_lookup',
    args: { code: 'd450' },
    sources: ['who'],
    protects: 'd450 is Walking, an activity',
    check: (s) => {
      assert.equal(s.code, 'd450');
      assert.match(s.title, /walking/i);
    },
  },

  // ── LOINC (NLM Clinical Tables) ───────────────────────────────────────────
  {
    id: 'loinc_search-glucose',
    tool: 'loinc_search',
    args: { query: 'glucose', max_results: 5 },
    sources: ['clinicaltables'],
    protects: 'glucose returns LOINC codes about glucose',
    check: (s) => {
      assert.ok(s.items.length > 0, 'no items');
      has(s.items, (i: Json) => /glucose/i.test(JSON.stringify(i)), 'items');
      has(s.items, (i: Json) => /^\d+-\d$/.test(i.loinc_num ?? i.LOINC_NUM ?? ''), 'items');
    },
  },
  {
    id: 'loinc_details-2339-0',
    tool: 'loinc_details',
    args: { loinc_num: '2339-0' },
    sources: ['clinicaltables'],
    protects: '2339-0 is blood glucose, and no status is invented',
    check: (s, text) => {
      assert.equal(s.loinc_num, '2339-0');
      assert.match(s.long_common_name, /glucose/i);
      // 4.3.0: "Active" was written for every term although the source serves no status.
      assert.notEqual(s.status, 'Active');
      assert.match(text, /loinc\.org/i);
    },
  },
  {
    id: 'loinc_answers-72166-2',
    tool: 'loinc_answers',
    args: { loinc_num: '72166-2' },
    sources: ['clinicaltables'],
    protects: 'tobacco smoking status has its answer list',
    check: (s) => {
      assert.ok(s.answers.length >= 3, `only ${s.answers.length} answers`);
      has(s.answers, (a: Json) => /smok/i.test(JSON.stringify(a)), 'answers');
    },
  },
  {
    id: 'loinc_panels-24331-1',
    tool: 'loinc_panels',
    args: { loinc_num: '24331-1' },
    sources: ['clinicaltables'],
    protects: 'the lipid panel contains total cholesterol (2093-3)',
    check: (s) => has(s.panel.items, (i: Json) => i.loinc_num === '2093-3', 'panel.items'),
  },

  // ── RxNorm / ATC (NLM RxNav) ──────────────────────────────────────────────
  {
    id: 'rxnorm_search-metformin',
    tool: 'rxnorm_search',
    args: { query: 'metformin', max_results: 10 },
    sources: ['rxnav'],
    protects: 'metformin returns metformin concepts',
    check: (s) => {
      assert.ok(s.drugs.length > 0, 'no drugs');
      assert.ok(
        s.drugs.every((d: Json) => /metformin/i.test(d.name)),
        'a drug without metformin in its name',
      );
    },
  },
  {
    id: 'rxnorm_concept-6809',
    tool: 'rxnorm_concept',
    args: { rxcui: '6809' },
    sources: ['rxnav'],
    protects: 'RxCUI 6809 is the ingredient metformin, active',
    check: (s) => {
      assert.equal(s.found, true);
      assert.match(s.name, /^metformin$/i);
      assert.equal(s.tty, 'IN');
    },
  },
  {
    id: 'rxnorm_ingredients-861007',
    tool: 'rxnorm_ingredients',
    args: { rxcui: '861007' },
    sources: ['rxnav'],
    protects: 'metformin 500 mg tablet has ONE ingredient, not the 17 combinations (4.3.2)',
    check: (s) => {
      assert.equal(s.ingredients.length, 1, JSON.stringify(s.ingredients.map((i: Json) => i.name)));
      assert.match(s.ingredients[0].name, /metformin/i);
    },
  },
  {
    id: 'rxnorm_classes-6809',
    tool: 'rxnorm_classes',
    args: { rxcui: '6809' },
    sources: ['rxnav'],
    protects: "metformin is a biguanide and does not inherit its combinations' classes (4.3.x)",
    check: (s) => {
      has(s.classes, (c: Json) => /biguanide/i.test(JSON.stringify(c)), 'classes');
      assert.doesNotMatch(JSON.stringify(s.classes), /sulfonylurea/i);
    },
  },
  {
    id: 'rxnorm_ndc-861007',
    tool: 'rxnorm_ndc',
    args: { rxcui: '861007' },
    sources: ['rxnav'],
    protects: 'metformin 500 mg tablet has 11-digit NDCs',
    check: (s) => {
      assert.ok(s.ndcs.length > 0, 'no NDCs');
      has(s.ndcs, (n: Json) => /^\d{11}$/.test(typeof n === 'string' ? n : (n.ndc ?? '')), 'ndcs');
    },
  },
  {
    id: 'atc_classify-metformin-500mg',
    tool: 'atc_classify',
    args: { drug_name: 'metformin 500 mg' },
    sources: ['rxnav'],
    protects: 'a strength in the name still yields A10BA (4.3.0/4.3.1 finding)',
    check: (s) => has(s.matches, (m: Json) => /^A10BA/.test(JSON.stringify(m).match(/A10\w*/)?.[0] ?? ''), 'matches'),
  },
  {
    id: 'atc_lookup-A10BA',
    tool: 'atc_lookup',
    args: { atc_code: 'A10BA' },
    sources: ['rxnav'],
    protects: 'A10BA is the biguanides class',
    check: (s) => {
      assert.equal(s.found, true);
      assert.match(JSON.stringify(s.details), /biguanide/i);
    },
  },
  {
    id: 'atc_members-A10BA',
    tool: 'atc_members',
    args: { atc_code: 'A10BA' },
    sources: ['rxnav'],
    protects: 'metformin is a member of A10BA',
    check: (s) => has(s.members, (m: Json) => /metformin/i.test(JSON.stringify(m)), 'members'),
  },

  // ── MeSH (NLM) ────────────────────────────────────────────────────────────
  {
    id: 'mesh_search-hypertension',
    tool: 'mesh_search',
    args: { query: 'hypertension', match: 'exact' },
    sources: ['mesh'],
    protects: 'hypertension resolves to D006973',
    check: (s) => has(s.descriptors, (d: Json) => d.id === 'D006973', 'descriptors'),
  },
  {
    id: 'mesh_descriptor-D003920-pt',
    tool: 'mesh_descriptor',
    args: { mesh_id: 'D003920', language: 'pt' },
    sources: ['mesh'],
    protects: 'asking pt says which language the label came in (4.3.0 finding)',
    check: (s) => {
      assert.equal(s.id, 'D003920');
      assert.match(s.label, /diabet/i);
      assert.ok(typeof s.label_language === 'string' && s.label_language.length > 0, 'label_language missing');
    },
  },
  {
    id: 'mesh_tree-D003920',
    tool: 'mesh_tree',
    args: { mesh_id: 'D003920' },
    sources: ['mesh'],
    protects: 'both trees of diabetes mellitus carry their number (4.3.3: a failed fetch left one empty)',
    check: (s) => {
      const numbers = s.tree_numbers.map((t: Json) => t.tree_number);
      assert.ok(numbers.includes('C19.246'), JSON.stringify(numbers));
      assert.ok(numbers.includes('C18.452.394.750'), JSON.stringify(numbers));
    },
  },
  {
    id: 'mesh_qualifiers-D003920',
    tool: 'mesh_qualifiers',
    args: { mesh_id: 'D003920' },
    sources: ['mesh'],
    protects: 'diabetes mellitus allows the drug therapy qualifier',
    check: (s) => has(s.qualifiers, (q: Json) => /drug therapy/i.test(JSON.stringify(q)), 'qualifiers'),
  },

  // ── CID-10 (bundled DataSUS) ──────────────────────────────────────────────
  {
    id: 'cid10_search-infarto',
    tool: 'cid10_search',
    args: { query: 'infarto agudo do miocárdio' },
    sources: [],
    protects: 'the Portuguese term finds I21',
    check: (s) => has(s.hits, (h: Json) => /^I21/.test(JSON.stringify(h).match(/I2\d[\d.]*/)?.[0] ?? ''), 'hits'),
  },
  {
    id: 'cid10_lookup-I21',
    tool: 'cid10_lookup',
    args: { code: 'I21' },
    sources: [],
    protects: 'I21 is acute myocardial infarction in Portuguese',
    check: (s) => {
      assert.equal(s.found, true);
      assert.match(JSON.stringify(s.hit), /infarto agudo do mioc/i);
    },
  },
  {
    id: 'cid10_chapters',
    tool: 'cid10_chapters',
    args: {},
    sources: [],
    protects: 'CID-10 has 22 chapters',
    check: (s) => assert.equal(s.chapters.length, 22),
  },
  {
    id: 'cid10_chapter-9',
    tool: 'cid10_chapter',
    args: { num: 9 },
    sources: [],
    protects: 'chapter IX is the circulatory system (I00-I99)',
    check: (s) => {
      assert.equal(s.found, true);
      assert.match(JSON.stringify(s.chapter), /circulat/i);
    },
  },
  {
    id: 'map_icd10_to_icd11-E11',
    tool: 'map_icd10_to_icd11',
    args: { icd10_code: 'E11' },
    sources: [],
    protects: 'WHO table maps E11 to 5A11',
    check: (s) => {
      assert.equal(s.found, true);
      assert.match(JSON.stringify(s.primary), /5A11/);
    },
  },

  // ── Cross-terminology ─────────────────────────────────────────────────────
  {
    id: 'validate_codes-mixed',
    tool: 'validate_codes',
    args: {
      codes: [
        { code: 'I21', terminology: 'cid10' },
        { code: 'ZZ99', terminology: 'cid10' },
        { code: '2339-0', terminology: 'loinc' },
      ],
    },
    sources: ['clinicaltables'],
    protects: 'a real code is valid and an invented one is not',
    check: (s) => {
      assert.equal(s.total, 3);
      assert.equal(s.valid_count, 2);
      assert.equal(s.invalid_count, 1);
    },
  },
  {
    id: 'find_equivalent-asthma',
    tool: 'find_equivalent',
    args: { term: 'asthma', target_terminologies: ['icd11', 'mesh'] },
    sources: ['who', 'mesh'],
    protects: 'asthma finds ICD-11 CA23 and MeSH D001249',
    check: (s) => {
      const all = JSON.stringify(s.results);
      assert.match(all, /CA23/);
      assert.match(all, /D001249/);
    },
  },
  {
    id: 'match_value_set-hypertension',
    tool: 'match_value_set',
    args: {
      terms: ['hipertensão essencial'],
      value_set: [
        { code: 'I10', terminology: 'cid10' },
        { code: 'E11', terminology: 'cid10' },
      ],
    },
    sources: [],
    protects: 'only value-set members are suggested, the right one first',
    check: (s) => {
      assert.equal(s.results[0].best?.code, 'I10');
      assert.doesNotMatch(JSON.stringify(s.results), /"E11"/);
    },
  },
  {
    id: 'compose_functioning-walking-speed',
    tool: 'compose_functioning',
    args: { term: 'walking speed' },
    sources: ['who', 'clinicaltables'],
    protects: 'walking speed codes ICF d450; no postcoordinated grouping as a condition (4.3.0)',
    check: (s) => {
      assert.match(JSON.stringify(s.functioning), /d450/);
      // 4.3.0: only stem codes; a postcoordinated grouping ("PG50&XE3HC") has no FHIR coding.
      for (const c of s.conditions.items) {
        assert.ok(c.coding !== null, `condition without coding: ${JSON.stringify(c)}`);
        assert.ok(!String(c.code).includes('&'), `postcoordinated condition: ${c.code}`);
      }
    },
  },
  {
    id: 'harmonize_terms-three-domains',
    tool: 'harmonize_terms',
    args: {
      terms: [
        { term: 'type 2 diabetes', domain: 'diagnosis' },
        { term: 'metformin', domain: 'drug' },
        { term: 'hemoglobin a1c', domain: 'lab' },
      ],
    },
    sources: ['who', 'rxnav', 'clinicaltables'],
    protects: 'each domain lands in its terminology (5A11, 6809, a LOINC A1c)',
    check: (s) => {
      const r = JSON.stringify(s.results);
      assert.match(r, /5A11/);
      assert.match(r, /6809/);
      assert.match(r, /4548-4|17856-6|4549-2/);
    },
  },

  // ── Versioning ────────────────────────────────────────────────────────────
  {
    id: 'terminology_versions-all',
    tool: 'terminology_versions',
    args: {},
    sources: [],
    protects: 'every served terminology reports its version',
    check: (s) => {
      assert.ok(s.total >= 7, `only ${s.total}`);
      for (const t of ['icd11', 'loinc', 'rxnorm', 'mesh', 'atc', 'cid10', 'icf']) {
        assert.match(JSON.stringify(s.terminologies), new RegExp(`"${t}"`, 'i'), `${t} missing`);
      }
    },
  },
  {
    id: 'terminology_diff-icd11',
    tool: 'terminology_diff',
    args: { terminology: 'icd11' },
    sources: [],
    protects: 'the diff answer says whether a diff exists and where the changelog is',
    check: (s) => {
      assert.equal(typeof s.diff_available, 'boolean');
      assert.match(String(s.changelog_url), /^https:\/\//);
    },
  },

  // ── Deep Research contract ────────────────────────────────────────────────
  {
    id: 'search-diabetes',
    tool: 'search',
    args: { query: 'diabetes' },
    // Bundled CID-10 + versions, plus a live fan-out to ICD-11, LOINC, RxNorm and MeSH.
    sources: ['who', 'clinicaltables', 'rxnav', 'mesh'],
    protects: 'search returns fetchable ids for diabetes',
    check: (s) => {
      assert.ok(s.results.length > 0, 'no results');
      has(s.results, (r: Json) => /diabet/i.test(r.title), 'results');
      for (const r of s.results) assert.match(r.id, /^[a-z0-9-]+:/, `id without prefix: ${r.id}`);
    },
  },
  {
    id: 'fetch-cid10-I21',
    tool: 'fetch',
    args: { id: 'cid10:I21' },
    sources: [],
    protects: 'a CID-10 id fetches the full document',
    check: (s) => {
      assert.equal(s.id, 'cid10:I21');
      assert.match(s.title, /I21/);
      assert.match(s.text, /infarto/i);
    },
  },
];
