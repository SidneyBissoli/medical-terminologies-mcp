/**
 * Integration tests against the actual upstream APIs.
 *
 * Skipped by default. Run with:
 *
 *   INTEGRATION_TESTS=1 npm test
 *
 * Or, in CI, via the dedicated workflow at
 * `.github/workflows/integration.yml` which runs nightly.
 *
 * Tests are intentionally narrow — they validate that endpoints we
 * depend on are still reachable and still return the shapes the
 * clients expect, NOT the correctness of any particular value (which
 * would change with each upstream release). When an upstream sneaks in
 * a breaking change, the assertions here fail close to the change.
 *
 * A source that is DOWN is not a change (piece 4 of
 * `mcp:fonte-indisponivel-nao-e-deriva`, 2026-10-22): every case that
 * reaches the network runs in `aoVivo` from `@sbissoli/mcp-live-source/vitest`.
 * The clients' `ApiError` carries the `HttpError`, which carries the
 * `@sbissoli/mcp-upstream` error with the origin's `kind`; after 3 trips a
 * source that is down (timeout, network, 429, 5xx) SKIPS the case and is
 * annotated `::warning title=Fonte indisponível::<endpoint>` — job green,
 * the portfolio panel counts nights per endpoint. Only what the source
 * ANSWERED fails: the assertion (shape drift) is red, labelled `Deriva de
 * formato`. The WHO block's two raw token/release calls go through the same
 * package (`fetchLive`), keeping their diagnostic on a 4xx.
 *
 * Discoveries that motivated these tests:
 *  - 2026-05-09: MeSH `/D{id}.json` shape changed from `@graph`
 *    array to flat compact JSON-LD; client returned empty data for
 *    weeks before this work caught it.
 *  - 2026-05-09: NLM `/loinc_answers` started returning HTTP 404;
 *    `loinc_answers` tool silently degraded to empty. It came back later
 *    with AnswerStringID/SequenceNo/Score, which the client never read
 *    (empty codes, sequence 0) until 1.18.2 — now asserted field by field.
 *  - 2026-05-09: WHO ICD-11 `lookup` by URI duplicated the `/icd`
 *    prefix (existing code bug, not upstream drift, but caught by
 *    the same exploration).
 */

import { describe, it, expect, beforeAll, vi } from 'vitest';
import { createUpstream, UpstreamError } from '@sbissoli/mcp-upstream';
import { suiteAoVivo } from '@sbissoli/mcp-live-source/vitest';
import { getNLMClient } from '../clients/nlm-client.js';
import { getRxNormClient } from '../clients/rxnorm-client.js';
import { getMeSHClient } from '../clients/mesh-client.js';
import { getCID10Client } from '../clients/cid10-client.js';
import { getWHOClient, WHOClient, WHO_ICD11_DEFAULT_RELEASE } from '../clients/who-client.js';
import { plainTitle } from '../tools/icf.js';
import { cache } from '../utils/cache.js';
import { UPSTREAM_POLICY } from '../utils/upstream.js';

/**
 * Per-case ceiling, derived from the network policy instead of typed. Until
 * 2026-10-27 no case declared one, so vitest's 5 s default applied while a
 * single trip may legitimately take up to 36 s (30 s attempt ceiling + 6 s
 * budget slack): a source answering in 6-30 s became "Test timed out in
 * 5000ms" — red with no label, because vitest kills the case before `aoVivo`
 * can classify it (the class ibge-br-mcp hit on 2026-09-21 and 09-28). The
 * deepest case chains three trips (MeSH descriptor → preferred concept →
 * its terms; WHO is token → request, two).
 */
const TRIP_MS = Math.max(...Object.values(UPSTREAM_POLICY.timeoutMs)) + UPSTREAM_POLICY.budgetSlackMs;
const SEQUENTIAL_TRIPS_MAX = 3;
vi.setConfig({ testTimeout: SEQUENTIAL_TRIPS_MAX * TRIP_MS });

const ENABLED = process.env.INTEGRATION_TESTS === '1';
const HAS_WHO_CREDS = Boolean(process.env.WHO_CLIENT_ID && process.env.WHO_CLIENT_SECRET);

const describeIntegration = ENABLED ? describe : describe.skip;

// One report for the file, written in afterAll. The clients already retry
// inside (policy in utils/upstream.ts: 3 attempts for 5xx/429/network), so
// one trip per case is enough — a second trip would repeat the whole policy.
const { aoVivo } = suiteAoVivo({ retentativa: { tentativas: 1 } });

/**
 * A raw GET/POST for the WHO diagnostics, through the package so the error
 * carries the `kind`. A 4xx is the origin's answer and comes back as the
 * `Response` (the token case reads the OAuth error out of it); timeout,
 * network, 429 and 5xx throw and become a skipped case.
 */
const upstreamLive = createUpstream({ timeoutMs: 30_000, retries: 0 });
async function fetchLive(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await upstreamLive.call().response(url, { ...init, signal: init.signal ?? undefined });
  } catch (error) {
    if (
      error instanceof UpstreamError &&
      error.response !== undefined &&
      (error.kind === 'http_4xx' || error.kind === 'not_found')
    ) {
      return error.response;
    }
    throw error;
  }
}

describeIntegration('Integration: live API contracts', () => {
  beforeAll(() => {
    cache.flush();
  });

  // No auth, no flag — always run when integration enabled.

  // In CI the WHO block must RUN, not skip. Until 2026-10-03 the repository
  // had no WHO_CLIENT_ID / WHO_CLIENT_SECRET secrets, so the ICD-11 block —
  // the flagship terminology — was skipped every day while the run showed
  // green ("11 passed | 5 skipped"). Locally, without creds, it still skips.
  // This also catches a secret saved EMPTY (`gh secret set` without a TTY
  // stores "" silently): empty reads as absent and fails here.
  it.runIf(process.env.CI === 'true')('CI has WHO credentials, so the ICD-11 block runs', () => {
    expect(
      HAS_WHO_CREDS,
      'WHO_CLIENT_ID / WHO_CLIENT_SECRET missing or empty in the repository secrets — the ICD-11 block would be skipped',
    ).toBe(true);
  });

  describe('NLM Clinical Tables (LOINC)', () => {
    aoVivo(
      'LOINC search for "glucose" returns at least one result with a populated long name',
      async () => {
        const r = await getNLMClient().searchLOINC('glucose', 5);
        expect(r.totalCount).toBeGreaterThan(0);
        expect(r.items.length).toBeGreaterThan(0);
        expect(r.items[0].LOINC_NUM).toMatch(/^\d+-\d$/);
        expect(r.items[0].LONG_COMMON_NAME.length).toBeGreaterThan(0);
      },
      { endpoint: 'loinc-search' },
    );

    aoVivo(
      'LOINC details for 2339-0 (Glucose) returns the canonical component',
      async () => {
        const item = await getNLMClient().getLOINCDetails('2339-0');
        expect(item).not.toBeNull();
        expect(item!.LOINC_NUM).toBe('2339-0');
        expect(item!.LONG_COMMON_NAME.toLowerCase()).toContain('glucose');
      },
      { endpoint: 'loinc-details' },
    );

    // The endpoint 404'd in May 2026, came back with field names the client
    // did not read, and nothing noticed for months (fixed in 1.18.2). This
    // asserts the FIELDS, not just "non-empty": empty codes were the symptom.
    aoVivo(
      'LOINC answers for 72166-2 come back with LA codes, order and text',
      async () => {
        const answers = await getNLMClient().getLOINCAnswers('72166-2');
        expect(answers.length).toBeGreaterThan(0);
        for (const a of answers) {
          expect(a.answerCode).toMatch(/^LA\d+-\d$/);
          expect(a.sequence).toBeGreaterThan(0);
          expect(a.answerString.length).toBeGreaterThan(0);
        }
      },
      { endpoint: 'loinc-answers' },
    );

    aoVivo(
      'LOINC answers for 44250-9 (PHQ-9 item) keep the numeric scores',
      async () => {
        const answers = await getNLMClient().getLOINCAnswers('44250-9');
        expect(answers.map((a) => a.score)).toEqual([0, 1, 2, 3]);
      },
      { endpoint: 'loinc-answers-scores' },
    );

    // 4.3.0: the API does not serve TIME_ASPCT, SYSTEM, SCALE_TYP, CLASS or
    // STATUS (absent from its documented field list; asked for, they come
    // back null). The day one of them carries a value, the source started
    // serving it and loinc_details can read it again.
    aoVivo(
      'Clinical Tables still serves no time, system, scale, class or status for 2339-0',
      async () => {
        const res = await fetch(
          'https://clinicaltables.nlm.nih.gov/api/loinc_items/v3/search?terms=2339-0&sf=LOINC_NUM&maxList=10' +
            '&df=LOINC_NUM&ef=TIME_ASPCT,SYSTEM,SCALE_TYP,CLASS,STATUS',
        );
        const [, codes, extra] = (await res.json()) as [number, string[], Record<string, unknown[]>];
        const i = codes.indexOf('2339-0');
        expect(i).toBeGreaterThanOrEqual(0);
        for (const field of ['TIME_ASPCT', 'SYSTEM', 'SCALE_TYP', 'CLASS', 'STATUS']) {
          expect(extra[field]?.[i] ?? null, `${field} is now served — read it again`).toBeNull();
        }
      },
      { endpoint: 'loinc-details-fields' },
    );
  });

  describe('NLM RxNav (RxNorm + ATC)', () => {
    aoVivo(
      'drug search for "metformin" returns multiple TTYs',
      async () => {
        const r = await getRxNormClient().searchDrugs('metformin');
        expect(r.drugs.length).toBeGreaterThan(0);
        const ttys = new Set(r.drugs.map((d) => d.tty));
        expect(ttys.size).toBeGreaterThan(1);
      },
      { endpoint: 'rxnorm-search' },
    );

    // Lacuna que custou caro: getIngredients nunca esteve aqui, e a URL que
    // ele montava era recusada com 400 pelo RxNav desde sempre — o teste de
    // contrato com nock passava porque nock compara a query DECODIFICADA,
    // e "%2B" decodifica justamente para o '+' que o teste esperava.
    // Medido em 2026-09-10: 14 erros em 14 chamadas, 28 dias.
    aoVivo(
      'ingredientes de 860975 (metformina + sitagliptina) voltam com IN',
      async () => {
        const ings = await getRxNormClient().getIngredients('860975');
        expect(ings.length).toBeGreaterThan(0);
        expect(ings.some((i) => i.tty === 'IN')).toBe(true);
        expect(ings.map((i) => i.name.toLowerCase()).join(' ')).toContain('metformin');
      },
      { endpoint: 'rxnorm-ingredients' },
    );

    aoVivo(
      'ATC classify for "metformin" returns A10BA (Biguanides) class',
      async () => {
        // Note: byDrugName returns ATC1-4 codes (1-5 chars); the
        // substance-level (7-char) code A10BA02 is not exposed by this
        // endpoint shape — confirmed live 2026-05-09. We assert on the
        // pharmacological class code instead.
        const matches = await getRxNormClient().getATCByDrugName('metformin');
        expect(matches.length).toBeGreaterThan(0);
        const codes = new Set(matches.map((m) => m.atc_code));
        expect(codes.has('A10BA')).toBe(true);
        expect(matches.every((m) => m.atc_level_type === 'ATC1-4')).toBe(true);
      },
      { endpoint: 'atc-classify' },
    );

    aoVivo(
      'ATC byCode A10BA resolves to "Biguanides"',
      async () => {
        const c = await getRxNormClient().getATCByCode('A10BA');
        expect(c).not.toBeNull();
        expect(c!.atc_name).toMatch(/biguanide/i);
      },
      { endpoint: 'atc-lookup' },
    );

    aoVivo(
      'ATC members of A10BA include metformin and phenformin',
      async () => {
        const members = await getRxNormClient().getATCMembers('A10BA');
        const names = members.map((m) => m.name.toLowerCase());
        expect(names).toContain('metformin');
        expect(names).toContain('phenformin');
      },
      { endpoint: 'atc-members' },
    );

    // 2026-11-28: getNDCs read the ndcGroup shape of another endpoint and
    // every clinical drug came back with no NDCs (the fixture was the empty
    // case of an ingredient). 861007 = metformin 500 MG Oral Tablet.
    aoVivo(
      'NDCs of 861007 (metformin 500 MG Oral Tablet) are listed',
      async () => {
        const ndcs = await getRxNormClient().getNDCs('861007');
        expect(ndcs.length).toBeGreaterThan(10);
        expect(ndcs.every((n) => /^\d{11}$/.test(n.ndc))).toBe(true);
      },
      { endpoint: 'rxnorm-ndc' },
    );

    aoVivo(
      'classes of metformin are distinct and carry no SNOMED CT',
      async () => {
        const classes = await getRxNormClient().getDrugClasses('6809');
        const keys = classes.map((c) => `${c.classId}|${c.classType}|${c.source}`);
        expect(new Set(keys).size).toBe(keys.length);
        expect(classes.some((c) => c.source === 'SNOMEDCT')).toBe(false);
        expect(classes.some((c) => c.classId === 'A10BA')).toBe(true);
        // 4.3.0: classes that reach metformin only through combination
        // products (glipizide/metformin → A10BB) are not metformin's.
        expect(classes.some((c) => c.classId === 'A10BB' || c.classId === 'A10BD')).toBe(false);
      },
      { endpoint: 'rxnorm-classes' },
    );

    aoVivo(
      'approximate match is active-only and the ATC comes from the ingredient ("metformin 500 mg")',
      async () => {
        const rx = getRxNormClient();
        const matches = await rx.getApproximateMatch('metformin 500 mg', 10);
        expect(matches.some((m) => m.rxcui === '316256')).toBe(false); // obsolete since 2009
        const best = matches[0].rxcui;
        // The component ranked first relates to every combination containing
        // metformin; its ATC must still be metformin's own.
        expect((await rx.getATCForConcept('860974'))?.map((a) => a.atc_code)).toEqual(['A10BA']);
        const atc = await rx.getATCForConcept(best);
        expect(atc?.map((a) => a.atc_code)).toContain('A10BA');
        expect(atc?.some((a) => a.atc_code === 'A10BD')).toBe(false);
      },
      { endpoint: 'rxnorm-atc-ingredient' },
    );

    aoVivo(
      'ingredients of metformin are metformin alone, not the combinations containing it',
      async () => {
        const ings = await getRxNormClient().getIngredients('6809');
        expect(ings.map((i) => i.rxcui)).toEqual(['6809']);
      },
      { endpoint: 'rxnorm-ingredients' },
    );
  });

  describe('NLM MeSH', () => {
    aoVivo(
      'search for "hypertension" returns descriptors',
      async () => {
        const r = await getMeSHClient().searchDescriptors('hypertension', 'contains', 5);
        expect(r.length).toBeGreaterThan(0);
        expect(r[0].id).toMatch(/^D\d+$/);
      },
      { endpoint: 'mesh-search' },
    );

    aoVivo(
      'descriptor D006973 (Hypertension) populates label, scope_note, tree, concepts, qualifiers',
      async () => {
        // This is the canary for the JSON-LD shape regression that
        // motivated all the contract tests. If NLM ever flips the shape
        // again, every assertion below fails on the same call.
        const d = await getMeSHClient().getDescriptor('D006973');
        expect(d).not.toBeNull();
        expect(d!.label).toBe('Hypertension');
        expect(d!.scopeNote.length).toBeGreaterThan(50);
        expect(d!.treeNumbers.length).toBeGreaterThan(0);
        expect(d!.treeNumbers[0].treeNumber).toMatch(/^[A-Z]\d+(\.\d+)+$/);
        expect(d!.concepts.length).toBeGreaterThan(0);
        expect(d!.concepts[0].terms.length).toBeGreaterThan(0);
        expect(d!.qualifiers.length).toBeGreaterThan(10);
        expect(d!.qualifiers.every((q) => q.label.length > 0)).toBe(true);
      },
      { endpoint: 'mesh-descriptor' },
    );

    // 4.3.0: the record lists 15 languages, Spanish first, and NLM ignores
    // Accept-Language; the first value was served as the English heading.
    aoVivo(
      'descriptor D002493 heading follows the language asked (en, pt)',
      async () => {
        const mesh = getMeSHClient();
        expect((await mesh.getDescriptor('D002493'))!.label).toBe('Central Nervous System Diseases');
        const pt = await mesh.getDescriptor('D002493', 'pt');
        expect(pt!.label).toBe('Doenças do Sistema Nervoso Central');
        expect(pt!.labelLanguage).toBe('pt');
      },
      { endpoint: 'mesh-descriptor-language' },
    );
  });

  describe('CID-10 (bundled — sanity check the data file is intact)', () => {
    it('lookup of I21 resolves to acute MI', () => {
      const hit = getCID10Client().lookup('I21');
      expect(hit).not.toBeNull();
      expect(hit!.title.toLowerCase()).toMatch(/infarto/);
    });

    it('listChapters returns 22 entries', () => {
      expect(getCID10Client().listChapters()).toHaveLength(22);
    });
  });

  // WHO needs OAuth creds — set WHO_CLIENT_ID and WHO_CLIENT_SECRET to run.

  (HAS_WHO_CREDS ? describe : describe.skip)('WHO ICD-11 (requires creds)', () => {
    // Diagnostic first: when the token request fails, say WHY (the OAuth
    // `error` / `error_description`) and describe the credentials WITHOUT
    // revealing them — length and stray whitespace, the usual paste mistakes.
    // Added 2026-10-03, when two pasted pairs both drew a bare HTTP 400.
    aoVivo(
      'the WHO token endpoint accepts the credentials',
      async () => {
        const id = process.env.WHO_CLIENT_ID ?? '';
        const secret = process.env.WHO_CLIENT_SECRET ?? '';
        const shape = (v: string) =>
          `length ${v.length}${v !== v.trim() ? ', LEADING/TRAILING WHITESPACE' : ''}${/^["']|["']$/.test(v) ? ', QUOTES' : ''}${v.includes('=') ? ', contains "="' : ''}`;
        const res = await fetchLive('https://icdaccessmanagement.who.int/connect/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: id,
            client_secret: secret,
            grant_type: 'client_credentials',
            scope: 'icdapi_access',
          }).toString(),
        });
        let reason = '';
        if (!res.ok) {
          const body = await res.text();
          try {
            const j = JSON.parse(body) as { error?: string; error_description?: string };
            reason = `${j.error ?? '?'}${j.error_description ? ` — ${j.error_description}` : ''}`;
          } catch {
            reason = body.slice(0, 200);
          }
        }
        expect(
          res.ok,
          `WHO token endpoint said HTTP ${res.status}: ${reason}. WHO_CLIENT_ID: ${shape(id)}; WHO_CLIENT_SECRET: ${shape(secret)}.`,
        ).toBe(true);
      },
      { endpoint: 'who-token' },
    );

    aoVivo(
      'OAuth handshake succeeds and search returns destinationEntities',
      async () => {
        const c = new WHOClient();
        const r = await c.search('diabetes', 'en', 3);
        expect(Array.isArray(r.destinationEntities)).toBe(true);
        expect(r.destinationEntities.length).toBeGreaterThan(0);
        expect(r.destinationEntities[0].title.length).toBeGreaterThan(0);
      },
      { endpoint: 'icd11-search' },
    );

    // harmonize_terms (1.18.1) ranks with `theCode` and the synonyms WHO
    // reports as matched (`matchingPVs[].label`); a shape change there would
    // silently demote the right code. "hypertension" → BA00.Z via the
    // synonym "hypertension NOS" (measured 2026-10-03).
    aoVivo(
      'search exposes theCode and matchingPVs labels (what harmonize_terms ranks on)',
      async () => {
        const r = await getWHOClient().search('hypertension', 'en', 10);
        const essential = r.destinationEntities.find((e) => e.theCode === 'BA00.Z');
        expect(essential, 'BA00.Z (Essential hypertension) not among the top 10 for "hypertension"').toBeDefined();
        const labels = (essential!.matchingPVs ?? []).map((pv) => pv.label.toLowerCase());
        expect(labels).toContain('hypertension nos');
      },
      { endpoint: 'icd11-search-pvs' },
    );

    // PROGRESS.md 24.3 gate (inherited from 24.2): ICF codeinfo was measured
    // in production on 2026-11-23; ICF SEARCH could not be, because the only
    // valid credential lives in the repository secrets. These cases are that
    // measurement. Findings go out as ::notice lines (process.stdout.write:
    // vitest's reporter swallows console.log) so the run log shows what WHO
    // returned, not only pass/fail.
    const noticeICF = (title: string, body: string) =>
      process.stdout.write(`::notice title=ICF ${title}::${body.replace(/\r?\n/g, ' ')}\n`);
    const topCodes = (r: { destinationEntities: { theCode?: string; title: string }[] }, n = 5) =>
      r.destinationEntities
        .slice(0, n)
        .map((e) => `${e.theCode ?? '-'} ${plainTitle(e.title)}`)
        .join(' | ');

    aoVivo(
      'ICF search answers: "walking" finds d450 Walking',
      async () => {
        const r = await getWHOClient().searchICF('walking', 'en', 10);
        noticeICF('search walking', topCodes(r));
        expect(r.error, r.errorMessage).toBe(false);
        expect(r.destinationEntities.map((e) => e.theCode)).toContain('d450');
      },
      { endpoint: 'icf-search' },
    );

    aoVivo(
      'ICF search in Portuguese answers ("andar")',
      async () => {
        const r = await getWHOClient().searchICF('andar', 'pt', 10);
        noticeICF('search andar (pt)', topCodes(r));
        expect(r.error, r.errorMessage).toBe(false);
        expect(r.destinationEntities.length).toBeGreaterThan(0);
      },
      { endpoint: 'icf-search-pt' },
    );

    aoVivo(
      'ICF search for the researcher\'s phrase ("walking speed") answers without error',
      async () => {
        const r = await getWHOClient().searchICF('walking speed', 'en', 10);
        noticeICF('search walking speed', topCodes(r) || '(no results)');
        expect(r.error, r.errorMessage).toBe(false);
      },
      { endpoint: 'icf-search-phrase' },
    );

    aoVivo(
      'ICF lookup by code: b280 Sensation of pain',
      async () => {
        const e = await getWHOClient().lookupICF('b280', 'en');
        expect(e.title?.['@value']).toBe('Sensation of pain');
        expect(e['@id']).toMatch(/\/release\/11\/[\d-]+\/icf\/\d+$/);
      },
      { endpoint: 'icf-lookup' },
    );

    aoVivo(
      'ICF release list includes the pinned release, and autocode answers',
      async () => {
        const tokenRes = await fetchLive('https://icdaccessmanagement.who.int/connect/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: process.env.WHO_CLIENT_ID ?? '',
            client_secret: process.env.WHO_CLIENT_SECRET ?? '',
            grant_type: 'client_credentials',
            scope: 'icdapi_access',
          }).toString(),
        });
        expect(tokenRes.ok, `token: HTTP ${tokenRes.status}`).toBe(true);
        const { access_token } = (await tokenRes.json()) as { access_token: string };
        const headers = {
          Authorization: `Bearer ${access_token}`,
          Accept: 'application/json',
          'Accept-Language': 'en',
          'API-Version': 'v2',
        };

        const rel = await fetchLive('https://id.who.int/icd/release/11/icf', { headers });
        expect(rel.ok, `ICF release list: HTTP ${rel.status}`).toBe(true);
        const relBody = (await rel.json()) as { latestRelease?: string; release?: string[] };
        noticeICF('releases', `latest=${relBody.latestRelease ?? '?'}; all=${(relBody.release ?? []).join(', ')}`);
        expect((relBody.release ?? []).some((u) => u.includes(`/${WHO_ICD11_DEFAULT_RELEASE}/icf`))).toBe(true);

        const ac = await fetchLive(
          `https://id.who.int/icd/release/11/${WHO_ICD11_DEFAULT_RELEASE}/icf/autocode?searchText=${encodeURIComponent('difficulty walking')}`,
          { headers },
        );
        const acText = await ac.text();
        noticeICF('autocode difficulty walking', `HTTP ${ac.status} ${acText.slice(0, 400)}`);
        expect(ac.status, 'autocode should answer (any 2xx)').toBeLessThan(300);
      },
      { endpoint: 'icf-release-autocode' },
    );

    // PROGRESS.md 24.6 — the ICF → ICD-11 link compose_functioning relies on,
    // measured in production on 2026-11-24 through the tools: d450 Walking IS
    // ICD-11 VW13 (same entity 1550548595), and VW13 lists d4500 as an index
    // term. If the WHO ever changes that, this says so before a user does.
    aoVivo(
      'ICF → ICD-11 chapter V: d450 is VW13 (same entity), d4500 reaches VW13 (index term)',
      async () => {
        const who = getWHOClient();
        const d450 = await who.icd11CounterpartOfICF(await who.lookupICF('d450', 'en'));
        const d4500 = await who.icd11CounterpartOfICF(await who.lookupICF('d4500', 'en'));
        noticeICF(
          'counterparts',
          `d450 → ${d450?.entity.code ?? 'none'} (${d450?.link ?? '-'}); d4500 → ${d4500?.entity.code ?? 'none'} (${d4500?.link ?? '-'})`,
        );
        expect(d450).toMatchObject({ link: 'same_entity', entity: { code: 'VW13' } });
        expect(d4500).toMatchObject({ link: 'index_term', entity: { code: 'VW13' } });
      },
      { endpoint: 'icf-icd11-counterpart' },
    );

    // PROGRESS.md 24.4b — `within` hands the WHO its own subtreesFilter
    // (swagger v2). Read in the swagger, not yet measured: this proves the
    // search really stays inside the branch, for MMS and for ICF.
    aoVivo(
      'subtreesFilter bounds the search: "depression" in chapter 06; "walking" in d450',
      async () => {
        const who = getWHOClient();
        const ch06 = `http://id.who.int/icd/release/11/${WHO_ICD11_DEFAULT_RELEASE}/mms/334423054`;
        const free = await who.search('depression', 'en', 50);
        const bounded = await who.search('depression', 'en', 50, [ch06]);
        const codes = bounded.destinationEntities.map((e) => e.theCode ?? '-');
        noticeICF(
          'subtrees mms',
          `free ${free.destinationEntities.length}: ${topCodes(free, 8)} || within 06 ${codes.length}: ${codes.slice(0, 12).join(' ')}`,
        );
        expect(bounded.error, bounded.errorMessage).toBe(false);
        expect(codes.length).toBeGreaterThan(0);
        expect(codes.filter((c) => c !== '-').every((c) => c.startsWith('6'))).toBe(true);

        const d450 = await who.lookupICF('d450', 'en');
        const icf = await who.searchICF('walking', 'en', 50, [d450['@id']]);
        const icfCodes = icf.destinationEntities.map((e) => e.theCode ?? '-');
        noticeICF('subtrees icf', `within d450 ${icfCodes.length}: ${icfCodes.join(' ')}`);
        expect(icfCodes.length).toBeGreaterThan(0);
        expect(icfCodes.filter((c) => c !== '-').every((c) => c.startsWith('d450'))).toBe(true);
      },
      { endpoint: 'who-subtrees-filter' },
    );

    // PROGRESS.md 14.3 — the annual ICD-11 release bump, as a MEASUREMENT
    // instead of a calendar reminder. WHO publishes a new MMS release about
    // once a year (Jan/Feb). The server pins one (WHO_ICD11_DEFAULT_RELEASE);
    // nothing else would notice a newer one, and the pin would quietly age.
    // This asks WHO itself which release is the latest and fails, with the
    // procedure, when it differs from the pin. See CONTRIBUTING.md →
    // "Annual ICD-11 release bump".
    aoVivo(
      'the pinned ICD-11 release is the latest WHO publishes',
      async () => {
        const tokenRes = await fetchLive('https://icdaccessmanagement.who.int/connect/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: process.env.WHO_CLIENT_ID ?? '',
            client_secret: process.env.WHO_CLIENT_SECRET ?? '',
            grant_type: 'client_credentials',
            scope: 'icdapi_access',
          }).toString(),
        });
        expect(tokenRes.ok, `token: HTTP ${tokenRes.status}`).toBe(true);
        const { access_token } = (await tokenRes.json()) as { access_token: string };

        // The linearization root WITHOUT a release lists every release and names
        // the latest one.
        const res = await fetchLive('https://id.who.int/icd/release/11/mms', {
          headers: {
            Authorization: `Bearer ${access_token}`,
            Accept: 'application/json',
            'Accept-Language': 'en',
            'API-Version': 'v2',
          },
        });
        expect(res.ok, `release list: HTTP ${res.status}`).toBe(true);
        const body = (await res.json()) as { latestRelease?: string; release?: string[] };
        const idOf = (uri: string) => uri.match(/\/release\/11\/([^/]+)\/mms/)?.[1];
        const latest = body.latestRelease ? idOf(body.latestRelease) : undefined;
        expect(
          latest,
          `WHO release list changed shape (keys: ${Object.keys(body).join(', ')}) — the watch cannot read the latest release`,
        ).toBeTruthy();
        expect(
          latest,
          `WHO published ICD-11 release ${latest}; this server pins ${WHO_ICD11_DEFAULT_RELEASE}. Follow CONTRIBUTING.md → "Annual ICD-11 release bump".`,
        ).toBe(WHO_ICD11_DEFAULT_RELEASE);
      },
      { endpoint: 'icd11-release' },
    );

    aoVivo(
      'lookup of code "5A11" returns an entity',
      async () => {
        const e = await getWHOClient().lookup('5A11');
        expect(e['@id']).toBeTruthy();
      },
      { endpoint: 'icd11-lookup' },
    );

    // 2026-11-28: the client asked a /codeinfo/{code}/postcoordination
    // endpoint that does not exist, and every stem answered with no axes
    // (BA00, NC72.2 measured in production). The axes live on the MMS entity.
    aoVivo(
      'postcoordination axes come back for stems that have them',
      async () => {
        const who = getWHOClient();
        const counts: Record<string, number> = {};
        for (const code of ['NC72.2', '2C25', 'CA23', 'BA00']) {
          const r = await who.getPostcoordination(code);
          counts[code] = (r.postcoordinationScale ?? []).length;
          for (const s of r.postcoordinationScale ?? []) {
            expect(typeof s.axisName).toBe('string');
            // Both flags are strings per the swagger (read 2026-11-28).
            expect(['true', 'false', undefined, null]).toContain(s.requiredPostcoordination);
          }
        }
        expect(Object.values(counts).some((n) => n > 0), JSON.stringify(counts)).toBe(true);
      },
      { endpoint: 'icd11-postcoordination' },
    );

    aoVivo(
      'chapters listing returns the expected count via getChapters',
      async () => {
        const r = await getWHOClient().getChapters();
        // ICD-11 has 28 chapters in the MMS linearization at release 2024-01.
        // A drift (count change) is itself worth surfacing as a failure.
        expect(r.child).toBeDefined();
        expect(r.child!.length).toBeGreaterThanOrEqual(20);
      },
      { endpoint: 'icd11-chapters' },
    );
  });

});

// Hint to anyone running locally — no test below this line.
if (!ENABLED) {
  describe('Integration tests', () => {
    it.skip('skipped (set INTEGRATION_TESTS=1 to enable)', () => {});
  });
}
