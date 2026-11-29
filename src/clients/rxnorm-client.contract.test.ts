/**
 * Contract tests for RxNormClient and the ATC additions.
 *
 * Pin parsers against the actual NLM RxNav response shapes captured
 * live in src/__fixtures__/rxnorm/. Covers both classic RxNorm methods
 * and the newly added ATC trio (atc_classify / atc_lookup /
 * atc_members) — the atc_members case in particular caught a real
 * 400 during implementation when extra params were sent that RxClass
 * rejects, so it's worth pinning.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import nock from 'nock';
import { RxNormClient } from './rxnorm-client.js';
import { cache } from '../utils/cache.js';

const FIXTURES = join(process.cwd(), 'src', '__fixtures__', 'rxnorm');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fixture(name: string): any {
  return JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));
}

const HOST = 'https://rxnav.nlm.nih.gov';
const BASE = '/REST';

describe('RxNormClient — contract tests against captured live fixtures', () => {
  let client: RxNormClient;

  beforeEach(() => {
    cache.flush();
    client = new RxNormClient();
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  describe('searchDrugs', () => {
    it('flattens drugGroup.conceptGroup[].conceptProperties[] into a single drug list', async () => {
      nock(HOST).get(`${BASE}/drugs.json`).query({ name: 'metformin' }).reply(200, fixture('drugs-metformin.json'));

      const r = await client.searchDrugs('metformin');
      expect(r.drugs.length).toBeGreaterThan(10);
      // /drugs.json returns clinical-drug term types (SBD, SCD, BPCK,
      // GPCK) — not the ingredient-level IN. Every entry should at least
      // contain "metformin" in the name.
      const ttys = new Set(r.drugs.map((d) => d.tty));
      expect(ttys.size).toBeGreaterThan(1);
      expect(r.drugs.every((d) => d.name.toLowerCase().includes('metformin'))).toBe(true);
    });

    it('returns empty drugs list when API returns null drugGroup', async () => {
      nock(HOST).get(`${BASE}/drugs.json`).query(true).reply(200, { drugGroup: {} });
      const r = await client.searchDrugs('zzz_no_match');
      expect(r.drugs).toEqual([]);
    });
  });

  describe('getApproximateMatch', () => {
    it('parses approximateGroup.candidate[] with score/rank as integers', async () => {
      nock(HOST)
        .get(`${BASE}/approximateTerm.json`)
        .query(true)
        .reply(200, fixture('approximate-metfrmin.json'));

      const r = await client.getApproximateMatch('metfrmin', 5);
      expect(r.length).toBeGreaterThan(0);
      const top = r[0];
      expect(top.rxcui).toBeTruthy();
      expect(typeof top.score).toBe('number');
      expect(typeof top.rank).toBe('number');
      // Score is parsed from string in the upstream response — assert it
      // didn't fall back to 0 silently.
      expect(top.score).toBeGreaterThan(0);
    });
  });

  describe('getConcept', () => {
    it('reads the status from /historystatus.json (live Active fixture, 161)', async () => {
      // /rxcui/{id}/status.json is DEAD upstream (404 for valid concepts,
      // measured 2026-09-28); the status now comes from getRxcuiHistoryStatus.
      nock(HOST).get(`${BASE}/rxcui/161/properties.json`).reply(200, fixture('properties-161.json'));
      nock(HOST).get(`${BASE}/rxcui/161/historystatus.json`).reply(200, fixture('historystatus-161.json'));

      const c = await client.getConcept('161');
      expect(c).not.toBeNull();
      expect(c!.rxcui).toBe('161');
      expect(c!.name).toBe('acetaminophen');
      expect(c!.tty).toBe('IN');
      expect(c!.status).toBe('Active');
      expect(c!.remappedTo).toEqual([]);
    });

    it('reads the remap targets from derivedConcepts.remappedConcept[] (live Remapped fixture, 105048)', async () => {
      // 105048 is the getRxcuiHistoryStatus documentation example of a
      // Remapped concept; properties for it are synthetic because the client
      // needs them before it asks for the status.
      nock(HOST)
        .get(`${BASE}/rxcui/105048/properties.json`)
        .reply(200, { properties: { rxcui: '105048', name: 'Amantadine 100 MG Oral Capsule [Symmetrel]', tty: 'SBD' } });
      nock(HOST)
        .get(`${BASE}/rxcui/105048/historystatus.json`)
        .reply(200, fixture('historystatus-105048-remapped.json'));

      const c = await client.getConcept('105048');
      expect(c).not.toBeNull();
      expect(c!.status).toBe('Remapped');
      expect(c!.remappedTo).toEqual(['849389', '849394']);
    });

    it('falls back to Active when /historystatus.json fails (status is optional)', async () => {
      nock(HOST).get(`${BASE}/rxcui/161/properties.json`).reply(200, fixture('properties-161.json'));
      // A 404 is never retried (absence is the answer): one interceptor is enough.
      nock(HOST).get(`${BASE}/rxcui/161/historystatus.json`).reply(404, '');

      const c = await client.getConcept('161');
      expect(c).not.toBeNull();
      expect(c!.rxcui).toBe('161');
      // Default fallback when status was unavailable.
      expect(c!.status).toBe('Active');
    });

    it('returns null when /properties.json answers 200 with `{}` (the REAL not-found shape)', async () => {
      // Live capture 2026-09-28 (src/__fixtures__/rxnorm/properties-999999999-nonexistent.json):
      // RxNav does not 404 an unknown RxCUI — it answers 200 with an empty
      // object. The absence test is the missing `properties` key; the status
      // trip must not even be attempted (no interceptor registered for it,
      // and network is disabled, so an attempt would throw).
      nock(HOST)
        .get(`${BASE}/rxcui/999999999/properties.json`)
        .reply(200, fixture('properties-999999999-nonexistent.json'));

      const c = await client.getConcept('999999999');
      expect(c).toBeNull();
    });

    it('returns null when /properties.json 404s (kept in case upstream changes its mind)', async () => {
      nock(HOST).get(`${BASE}/rxcui/99999999/properties.json`).reply(404, '');

      const c = await client.getConcept('99999999');
      expect(c).toBeNull();
    });
  });

  describe('getIngredients', () => {
    it('flattens relatedGroup.conceptGroup[].conceptProperties[] tagging IN vs MIN', async () => {
      nock(HOST)
        .get(`${BASE}/rxcui/6809/related.json`)
        // 'IN MIN' com espaço, e não 'IN+MIN', porque o nock compara a query
        // DECODIFICADA: na URL vai `tty=IN+MIN`, e o '+' decodifica para
        // espaço. É essa normalização que escondeu o defeito — a asserção
        // sobre a URL crua, logo abaixo, é a que enxerga a diferença.
        .query({ tty: 'IN MIN' })
        .reply(200, fixture('related-6809-ingredients.json'));

      const ings = await client.getIngredients('6809');
      expect(ings.length).toBeGreaterThan(0);
      // For the metformin RxCUI, the response includes itself (IN).
      const metformin = ings.find((i) => i.name === 'metformin');
      expect(metformin).toBeDefined();
      expect(metformin!.isMultiple).toBe(false);
      // The fixture also relates metformin to the combinations that contain
      // it; those are not its ingredients (4.3.2).
      expect(ings.map((i) => i.rxcui)).toEqual(['6809']);
    });

    it('a combination product keeps its parts and its own combination (Janumet 861821)', async () => {
      nock(HOST)
        .get(`${BASE}/rxcui/861821/related.json`)
        .query(true)
        .reply(200, fixture('related-861821-ingredients.json'));
      const ings = await client.getIngredients('861821');
      expect(ings.map((i) => i.rxcui).sort()).toEqual(['593411', '6809', '729717']);
    });

    it('a single-drug component lists only its ingredient, not the 13 combinations (860974)', async () => {
      nock(HOST)
        .get(`${BASE}/rxcui/860974/related.json`)
        .query(true)
        .reply(200, fixture('related-860974-ingredients.json'));
      expect((await client.getIngredients('860974')).map((i) => i.rxcui)).toEqual(['6809']);
    });

    /**
     * A URL CRUA, não a decodificada.
     *
     * O teste acima passou verde por meses sobre uma ferramenta que falhava
     * 100% das vezes em produção: o cliente mandava `tty=IN%2BMIN` e o RxNav
     * respondia 400 "Path or Query Parameter error", mas o nock compara a
     * query já DECODIFICADA — e "%2B" decodifica exatamente para o '+' que a
     * expectativa pedia. Toda a diferença que importa desaparece antes da
     * comparação. Por isso esta asserção não passa por nock: lê a URL que o
     * `fetch` recebeu, byte a byte.
     */
    it('manda tty=IN+MIN com o mais LITERAL, que é o que o RxNav aceita', async () => {
      nock.enableNetConnect();
      const original = globalThis.fetch;
      const urls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return new Response(JSON.stringify(fixture('related-6809-ingredients.json')), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof globalThis.fetch;

      try {
        await client.getIngredients('6809');
      } finally {
        globalThis.fetch = original;
      }

      expect(urls).toHaveLength(1);
      expect(urls[0]).toContain('tty=IN+MIN');
      expect(urls[0]).not.toContain('%2B');
    });
  });

  describe('getDrugClasses', () => {
    it('extracts classId/className/classType across all relaSource families', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/class/byRxcui.json`)
        .query({ rxcui: '6809' })
        .reply(200, fixture('classes-byrxcui-6809.json'));
      nock(HOST).get(`${BASE}/rxcui/6809/properties.json`).reply(200, fixture('properties-6809.json'));

      const classes = await client.getDrugClasses('6809');
      expect(classes.length).toBeGreaterThan(0);
      // The captured response covers ATC, EPC, MoA, etc. — the parser
      // returns all in one flat list.
      const classTypes = new Set(classes.map((c) => c.classType));
      expect(classTypes.size).toBeGreaterThan(1);
    });

    it('keeps one entry per class and relationship, never SNOMED CT (live fixture: 313 rows)', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/class/byRxcui.json`)
        .query({ rxcui: '6809' })
        .reply(200, fixture('classes-byrxcui-6809.json'));
      nock(HOST).get(`${BASE}/rxcui/6809/properties.json`).reply(200, fixture('properties-6809.json'));

      const classes = await client.getDrugClasses('6809');
      const keys = classes.map((c) => `${c.classId}|${c.classType}|${c.source}`);
      expect(new Set(keys).size).toBe(keys.length);
      expect(classes.length).toBeLessThan(40);
      // 109082004 "Biguanide-containing product" is the SNOMED CT row of the fixture.
      expect(classes.some((c) => c.classId === '109082004')).toBe(false);
      expect(classes.some((c) => c.source === 'SNOMEDCT' || c.classType === 'STRUCT')).toBe(false);
      // ATC rows carry no rela: the vocabulary fills the source instead of ''.
      const atc = classes.filter((c) => c.classType === 'ATC1-4');
      expect(atc.length).toBeGreaterThan(0);
      expect(atc.every((c) => c.source === 'ATC' || c.source === 'ATCPROD')).toBe(true);
    });

    it('drops the classes that reach an ingredient only through combination products (live, 2026-11-28)', async () => {
      // 429 rows for metformin: "A10BB Sulfonylureas" comes only from
      // glipizide/metformin, "A10BD Combinations…" only from combinations.
      nock(HOST)
        .get(`${BASE}/rxclass/class/byRxcui.json`)
        .query({ rxcui: '6809' })
        .reply(200, fixture('classes-byrxcui-6809-2026-11-28.json'));
      nock(HOST).get(`${BASE}/rxcui/6809/properties.json`).reply(200, fixture('properties-6809.json'));

      const classes = await client.getDrugClasses('6809');
      const ids = classes.map((c) => c.classId);
      expect(ids).toContain('A10BA');
      expect(ids).not.toContain('A10BB');
      expect(ids).not.toContain('A10BD');
      // 21 distinct before the filter; the three removed are A10BD (ATC, ATCPROD) and A10BB (ATCPROD).
      expect(classes.length).toBe(18);
    });

    it('keeps combination classes when the concept asked about IS a combination', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/class/byRxcui.json`)
        .query({ rxcui: '729717' })
        .reply(200, fixture('atc-byrxcui-729717.json'));
      nock(HOST).get(`${BASE}/rxcui/729717/properties.json`).reply(200, fixture('properties-729717.json'));

      const ids = (await client.getDrugClasses('729717')).map((c) => c.classId).sort();
      expect(ids).toEqual(['A10BA', 'A10BD', 'A10BH']);
    });

    it('returns [] when rxclassDrugInfoList is missing', async () => {
      nock(HOST).get(`${BASE}/rxclass/class/byRxcui.json`).query(true).reply(200, {});
      nock(HOST).get(`${BASE}/rxcui/99999999/properties.json`).reply(200, {});
      expect(await client.getDrugClasses('99999999')).toEqual([]);
    });
  });

  describe('getNDCs and getRxcuiByNDC', () => {
    it('returns [] for ingredient-level RxCUI (no NDCs)', async () => {
      nock(HOST)
        .get(`${BASE}/rxcui/161/allndcs.json`)
        .query({ history: 0 })
        .reply(200, fixture('ndcs-161.json'));

      const ndcs = await client.getNDCs('161');
      expect(ndcs).toEqual([]);
    });

    it('lists the active NDCs of a clinical drug (live fixture, ndcConcept shape)', async () => {
      nock(HOST)
        .get(`${BASE}/rxcui/861007/allndcs.json`)
        .query({ history: 0 })
        .reply(200, fixture('ndcs-861007.json'));

      const ndcs = await client.getNDCs('861007');
      // Captured 2026-11-28: 515 active NDCs for metformin 500 MG Oral Tablet.
      expect(ndcs.length).toBeGreaterThan(100);
      expect(ndcs[0]).toEqual({ ndc: '00093104801', rxcui: '861007' });
      expect(ndcs.every((n) => /^\d{11}$/.test(n.ndc))).toBe(true);
      expect(new Set(ndcs.map((n) => n.ndc)).size).toBe(ndcs.length);
    });

    it('extracts rxcui from ndcStatus shape (synthetic populated fixture)', async () => {
      // The live /ndcstatus.json endpoint returns an UNKNOWN status with
      // empty rxcui for many NDCs (verified 2026-05-09 — captured in
      // ndcstatus.json fixture); a synthetic populated payload exercises
      // the happy path the parser is supposed to handle.
      nock(HOST)
        .get(`${BASE}/ndcstatus.json`)
        .query({ ndc: '12345-6789' })
        .reply(200, {
          ndcStatus: {
            ndc11: '12345067890',
            status: 'ACTIVE',
            rxcui: '198440',
            conceptName: 'fictional drug',
          },
        });

      const rxcui = await client.getRxcuiByNDC('12345-6789');
      expect(rxcui).toBe('198440');
    });

    it('returns null when ndcStatus.rxcui is empty (live UNKNOWN-status case)', async () => {
      nock(HOST)
        .get(`${BASE}/ndcstatus.json`)
        .query(true)
        .reply(200, fixture('ndcstatus.json'));

      expect(await client.getRxcuiByNDC('00378-1402')).toBeNull();
    });

    it('returns null when ndcStatus is absent', async () => {
      nock(HOST).get(`${BASE}/ndcstatus.json`).query(true).reply(200, {});
      expect(await client.getRxcuiByNDC('0000-0000-00')).toBeNull();
    });
  });

  // ===========================================================================
  // ATC tests
  // ===========================================================================

  describe('getATCForConcept (live fixtures, 2026-11-28)', () => {
    const atcOf = (rxcui: string, file: string) =>
      nock(HOST)
        .get(`${BASE}/rxclass/class/byRxcui.json`)
        .query({ rxcui, relaSource: 'ATC' })
        .reply(200, fixture(file));
    const related = (rxcui: string, file: string) =>
      nock(HOST).get(`${BASE}/rxcui/${rxcui}/related.json`).query(true).reply(200, fixture(file));
    const props = (rxcui: string, file: string) =>
      nock(HOST).get(`${BASE}/rxcui/${rxcui}/properties.json`).reply(200, fixture(file));

    it('an ingredient keeps only its own class, not the 13 combinations that contain it', async () => {
      props('6809', 'properties-6809.json');
      atcOf('6809', 'atc-byrxcui-6809.json');
      const atc = await client.getATCForConcept('6809');
      expect(atc?.map((a) => a.atc_code)).toEqual(['A10BA']);
    });

    it('a single-ingredient product reads its ingredient (861007 → metformin → A10BA)', async () => {
      props('861007', 'properties-861007.json');
      related('861007', 'related-861007-ingredients.json');
      atcOf('6809', 'atc-byrxcui-6809.json');
      const atc = await client.getATCForConcept('861007');
      expect(atc?.map((a) => [a.rxcui, a.atc_code])).toEqual([['6809', 'A10BA']]);
    });

    it('a salt reads its base ingredient, never the combinations containing it (235743)', async () => {
      props('235743', 'properties-235743.json');
      related('235743', 'related-235743-ingredients.json');
      atcOf('6809', 'atc-byrxcui-6809.json');
      expect((await client.getATCForConcept('235743'))?.map((a) => a.atc_code)).toEqual(['A10BA']);
    });

    it('a single-drug component reads its ingredient, not the 13 combinations containing it (860974)', async () => {
      // Live 2026-11-29: "metformin hydrochloride 500 MG" (SCDC) relates to
      // 1 IN and 13 MINs; the first cut of 4.3.0 read the MINs → A10BD.
      props('860974', 'properties-860974.json');
      related('860974', 'related-860974-ingredients.json');
      atcOf('6809', 'atc-byrxcui-6809.json');
      expect((await client.getATCForConcept('860974'))?.map((a) => a.atc_code)).toEqual(['A10BA']);
    });

    it('a combination product reads the combination (Janumet 861821 → 729717 → A10BD)', async () => {
      props('861821', 'properties-861821.json');
      related('861821', 'related-861821-ingredients.json');
      atcOf('729717', 'atc-byrxcui-729717.json');
      expect((await client.getATCForConcept('861821'))?.map((a) => a.atc_code)).toEqual(['A10BD']);
    });

    it('a retired RxCUI does not resolve: null (316256 answers `{}`)', async () => {
      props('316256', 'properties-316256-obsolete.json');
      expect(await client.getATCForConcept('316256')).toBeNull();
    });
  });

  describe('getApproximateMatch — active concepts only', () => {
    it('asks RxNav for option=1, which drops the obsolete 316256 for "metformin 500 mg"', async () => {
      nock(HOST)
        .get(`${BASE}/approximateTerm.json`)
        .query({ term: 'metformin 500 mg', maxEntries: '10', option: '1' })
        .reply(200, fixture('approximate-metformin-500mg-active.json'));
      const matches = await client.getApproximateMatch('metformin 500 mg', 10);
      expect(matches[0].rxcui).toBe('861007');
      expect(matches.some((m) => m.rxcui === '316256')).toBe(false);
    });
  });

  describe('getATCByDrugName', () => {
    it('parses byDrugName response with relaSource=ATC, surfaces minConcept + class fields', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/class/byDrugName.json`)
        .query({ drugName: 'metformin', relaSource: 'ATC' })
        .reply(200, fixture('atc-bydrug-metformin.json'));

      const matches = await client.getATCByDrugName('metformin');
      expect(matches.length).toBeGreaterThan(0);
      const first = matches[0];
      expect(first.rxcui).toBeTruthy();
      expect(first.drug_name).toBeTruthy();
      expect(first.tty).toBeTruthy();
      expect(first.atc_code).toMatch(/^[A-V]/);
      expect(first.atc_name).toBeTruthy();
      expect(first.atc_level_type).toBe('ATC1-4');
    });

    it('returns [] when the drug has no ATC mapping', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/class/byDrugName.json`)
        .query(true)
        .reply(200, { rxclassDrugInfoList: {} });

      const matches = await client.getATCByDrugName('zzz_unknown');
      expect(matches).toEqual([]);
    });
  });

  describe('getATCByCode', () => {
    it('resolves an ATC1-4 code (A10BA = Biguanides) via byId', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/class/byId.json`)
        .query({ classId: 'A10BA' })
        .reply(200, fixture('atc-byid-A10BA.json'));

      const c = await client.getATCByCode('A10BA');
      expect(c).not.toBeNull();
      expect(c!.atc_code).toBe('A10BA');
      expect(c!.atc_name).toBe('Biguanides');
      expect(c!.atc_level_type).toBe('ATC1-4');
    });

    it('returns null for substance-level codes (RxClass byId only knows ATC1-4)', async () => {
      // Live verification 2026-05-09: byId returns `{}` for 7-char
      // substance codes like A10BA02 — they're only retrievable via
      // byDrugName. The tool description warns about this; the client
      // surfaces it as null.
      nock(HOST)
        .get(`${BASE}/rxclass/class/byId.json`)
        .query({ classId: 'A10BA02' })
        .reply(200, fixture('atc-byid-A10BA02-empty.json'));

      const c = await client.getATCByCode('A10BA02');
      expect(c).toBeNull();
    });

    it('returns null on 404', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/class/byId.json`)
        .query({ classId: 'XXXXX' })
        .reply(404, '');
      expect(await client.getATCByCode('XXXXX')).toBeNull();
    });
  });

  describe('getATCMembers', () => {
    it('extracts SourceId from nodeAttr as source_atc_code', async () => {
      // Critical: this endpoint rejects extra params (like rela=isa_atc
      // or ttys=IN+MIN+PIN) with HTTP 400. Tests must mirror the
      // exact same param set the client sends — `classId` and
      // `relaSource=ATC`, nothing else.
      nock(HOST)
        .get(`${BASE}/rxclass/classMembers.json`)
        .query({ classId: 'A10BA', relaSource: 'ATC' })
        .reply(200, fixture('atc-members-A10BA.json'));

      const members = await client.getATCMembers('A10BA');
      expect(members.length).toBe(2);
      const codes = members.map((m) => m.source_atc_code).sort();
      expect(codes).toEqual(['A10BA01', 'A10BA02']);
      const names = members.map((m) => m.name).sort();
      expect(names).toEqual(['metformin', 'phenformin']);
    });

    it('returns empty array when class has no members', async () => {
      nock(HOST)
        .get(`${BASE}/rxclass/classMembers.json`)
        .query(true)
        .reply(200, { drugMemberGroup: {} });

      expect(await client.getATCMembers('A10BA')).toEqual([]);
    });
  });
});
