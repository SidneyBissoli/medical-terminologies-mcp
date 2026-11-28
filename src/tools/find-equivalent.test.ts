/**
 * Handler tests for the D2 ranked unified search (find_equivalent).
 *
 * Mocks two HTTP-backed terminologies (RxNorm + MeSH) with nock and pins
 * the server-side ranking pipeline end to end: match_score computation,
 * global rank assignment, per-terminology item ordering, cross-terminology
 * groups, the limit cap, and the ranking self-description. Per-upstream
 * parser correctness stays in the clients' contract tests.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import nock from 'nock';
import { toolRegistry } from '../server-core.js';
import { cache } from '../utils/cache.js';
import { upstreamIo } from '../utils/upstream.js';
import { FindEquivalentOutputSchema, FindEquivalentOutput } from '../types/index.js';

// Side-effect import — registers find_equivalent.
import './crosswalk.js';

const RXNAV = 'https://rxnav.nlm.nih.gov';
const MESH = 'https://id.nlm.nih.gov';

function rxnormDrugs(names: [string, string][]) {
  return {
    drugGroup: {
      conceptGroup: [
        {
          tty: 'IN',
          conceptProperties: names.map(([rxcui, name]) => ({ rxcui, name, synonym: '', tty: 'IN', language: 'ENG', suppress: 'N', umlscui: '' })),
        },
      ],
    },
  };
}

function meshLookup(items: [string, string][]) {
  return items.map(([id, label]) => ({
    resource: `http://id.nlm.nih.gov/mesh/${id}`,
    label,
  }));
}

async function callFindEquivalent(args: Record<string, unknown>): Promise<FindEquivalentOutput> {
  const handler = toolRegistry.getHandler('find_equivalent');
  expect(handler).toBeDefined();
  const result = await handler!(args);
  expect(result.isError).not.toBe(true);
  const parsed = FindEquivalentOutputSchema.safeParse(result.structuredContent);
  expect(parsed.success).toBe(true);
  return parsed.success ? parsed.data : (undefined as never);
}

describe('find_equivalent — ranked unified search', () => {
  beforeEach(() => {
    // The shared fetch really repeats 5xx/network now (backoff 1 s → 2 s):
    // the wait is silenced so a permanent-failure stub does not cost 3 s.
    vi.spyOn(upstreamIo, 'sleep').mockResolvedValue(undefined);
    cache.flush();
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it('scores, globally ranks, and reorders items across two terminologies', async () => {
    nock(RXNAV)
      .get('/REST/drugs.json')
      .query({ name: 'aspirin' })
      .reply(200, rxnormDrugs([
        ['1191', 'aspirin'],
        ['218299', 'aspirin / caffeine oral product'],
      ]));
    nock(MESH)
      .get('/mesh/lookup/descriptor')
      .query(true)
      .reply(200, meshLookup([['D001241', 'Aspirin']]));

    const out = await callFindEquivalent({
      term: 'aspirin',
      target_terminologies: ['rxnorm', 'mesh'],
    });

    expect(out.searched_terminologies).toEqual(['rxnorm', 'mesh']);
    expect(out.ranking.method).toBe('lexical');
    expect(out.ranking.note).toContain('computed by this server');

    const rx = out.results.rxnorm!;
    const mesh = out.results.mesh!;
    // Exact matches score 1.0; rxnorm precedes mesh in tie-break order.
    expect(rx.items[0]).toMatchObject({ code: '1191', title: 'aspirin', match_score: 1, rank: 1 });
    expect(mesh.items[0]).toMatchObject({ code: 'D001241', title: 'Aspirin', match_score: 1, rank: 2 });
    // The verbose candidate ranks below both exact matches.
    expect(rx.items[1].rank).toBe(3);
    expect(rx.items[1].match_score).toBeLessThan(1);
    // Items are ordered by rank within each terminology.
    expect(rx.items.map((i) => i.rank)).toEqual([...rx.items.map((i) => i.rank)].sort((a, b) => a - b));
  });

  it('groups lexically identical titles across terminologies (and only across)', async () => {
    nock(RXNAV)
      .get('/REST/drugs.json')
      .query({ name: 'aspirin' })
      .reply(200, rxnormDrugs([
        ['1191', 'aspirin'],
        ['999', 'ASPIRIN'], // same-terminology duplicate must NOT form a group alone
      ]));
    nock(MESH)
      .get('/mesh/lookup/descriptor')
      .query(true)
      .reply(200, meshLookup([['D001241', 'Aspirin']]));

    const out = await callFindEquivalent({
      term: 'aspirin',
      target_terminologies: ['rxnorm', 'mesh'],
    });

    expect(out.groups).toHaveLength(1);
    const group = out.groups[0];
    expect(group.normalized_title).toBe('aspirin');
    expect(group.terminologies).toEqual(['rxnorm', 'mesh']);
    // All three case-variants share the normalized title, so all are members.
    expect(group.members).toHaveLength(3);
    expect(group.members.every((m) => m.match_score === 1)).toBe(true);
  });

  it('returns empty groups when nothing matches across terminologies', async () => {
    nock(RXNAV)
      .get('/REST/drugs.json')
      .query({ name: 'metformin' })
      .reply(200, rxnormDrugs([['6809', 'metformin']]));
    nock(MESH)
      .get('/mesh/lookup/descriptor')
      .query(true)
      .reply(200, meshLookup([['D008687', 'Metformin hydrochloride']]));

    const out = await callFindEquivalent({
      term: 'metformin',
      target_terminologies: ['rxnorm', 'mesh'],
    });
    expect(out.groups).toEqual([]);
  });

  it('caps candidates per terminology at the limit param', async () => {
    nock(RXNAV)
      .get('/REST/drugs.json')
      .query({ name: 'statin' })
      .reply(200, rxnormDrugs([
        ['1', 'statin one'],
        ['2', 'statin two'],
        ['3', 'statin three'],
      ]));

    const out = await callFindEquivalent({
      term: 'statin',
      target_terminologies: ['rxnorm'],
      limit: 2,
    });
    expect(out.results.rxnorm!.items).toHaveLength(2);
  });

  it('an upstream failure yields error + empty items without breaking the other ranking', async () => {
    nock(RXNAV)
      .get('/REST/drugs.json')
      .query({ name: 'aspirin' })
      .times(3) // the shared fetch retries a 5xx twice (3 attempts); keep every attempt failing
      .reply(500, 'boom');
    nock(MESH)
      .get('/mesh/lookup/descriptor')
      .query(true)
      .reply(200, meshLookup([['D001241', 'Aspirin']]));

    const out = await callFindEquivalent({
      term: 'aspirin',
      target_terminologies: ['rxnorm', 'mesh'],
    });

    expect(out.results.rxnorm!.found).toBe(false);
    expect(out.results.rxnorm!.error).not.toBeNull();
    expect(out.results.rxnorm!.items).toEqual([]);
    // MeSH ranking is unaffected: its single exact match is global rank 1.
    expect(out.results.mesh!.items[0].rank).toBe(1);
  });

  it('markdown output carries the ranking note and per-item rank/score', async () => {
    nock(RXNAV)
      .get('/REST/drugs.json')
      .query({ name: 'aspirin' })
      .reply(200, rxnormDrugs([['1191', 'aspirin']]));

    const handler = toolRegistry.getHandler('find_equivalent')!;
    const result = await handler({ term: 'aspirin', target_terminologies: ['rxnorm'] });
    const text = (result.content[0] as { text: string }).text;
    expect(text).toContain('(rank 1, score 1.000)');
    expect(text).toContain('computed by this server');
  });
});

// PROGRESS.md 24.5a — the three failures measured on 2026-11-24.
describe('find_equivalent — source synonyms and wider LOINC pool (24.5a)', () => {
  const CT = 'https://clinicaltables.nlm.nih.gov';
  const WHO_TOKEN = 'https://icdaccessmanagement.who.int';
  const WHO_API = 'https://id.who.int';

  beforeEach(() => {
    vi.spyOn(upstreamIo, 'sleep').mockResolvedValue(undefined);
    cache.flush();
    process.env.WHO_CLIENT_ID = 'test-client';
    process.env.WHO_CLIENT_SECRET = 'test-secret';
    nock.disableNetConnect();
  });

  afterEach(() => {
    nock.cleanAll();
    nock.enableNetConnect();
  });

  it('ICD-11: the WHO synonym keeps BA41 on top for "heart attack" (title-only scoring put it last)', async () => {
    nock(WHO_TOKEN).post('/connect/token').reply(200, { access_token: 't', token_type: 'Bearer', expires_in: 3600 });
    nock(WHO_API)
      .get(/\/icd\/release\/11\/[\d-]+\/mms\/search/)
      .query(true)
      .reply(200, {
        error: false,
        resultChopped: false,
        words: [],
        destinationEntities: [
          { id: 'u1', theCode: 'BA41', title: 'Acute myocardial infarction', isLeaf: false, score: 1, matchingPVs: [{ propertyId: 'synonym', label: "<em class='found'>heart attack</em>", score: 1 }] },
          { id: 'u2', theCode: 'BD1Z', title: 'Heart failure, unspecified', isLeaf: true, score: 0.5, matchingPVs: [] },
        ],
      });

    const out = await callFindEquivalent({ term: 'heart attack', target_terminologies: ['icd11'] });
    expect(out.results.icd11!.items[0]).toMatchObject({ code: 'BA41', match_score: 1, matched_label: 'heart attack', rank: 1 });
    expect(out.results.icd11!.items[1]).toMatchObject({ code: 'BD1Z', matched_label: null });
  });

  it('LOINC: an exact title deep in the source order surfaces, and the per-terminology cut comes after ranking', async () => {
    const codes = Array.from({ length: 30 }, (_, i) => (i === 25 ? '29463-7' : `9${i}-0`));
    const rows = codes.map((c) => [c, c === '29463-7' ? 'Body weight' : `First Body weight Set ${c}`, '', '', '', '', '', '', '', '', '']);
    nock(CT)
      .get('/api/loinc_items/v3/search')
      .query((q) => Number(q.maxList) >= 50)
      .reply(200, [30, codes, null, rows]);

    const out = await callFindEquivalent({ term: 'body weight', target_terminologies: ['loinc'], limit: 3 });
    const items = out.results.loinc!.items;
    expect(items).toHaveLength(3);
    expect(items[0]).toMatchObject({ code: '29463-7', match_score: 1, rank: 1 });
  });

  it('MeSH: a lay word reaches its descriptor through the entry terms', async () => {
    nock(MESH).get('/mesh/lookup/descriptor').query(true).reply(200, []);
    nock(MESH)
      .get('/mesh/lookup/term')
      .query(true)
      .reply(200, [{ resource: 'http://id.nlm.nih.gov/mesh/T000866941', label: 'Heart Attack' }]);
    nock(MESH)
      .get('/mesh/sparql')
      .query((q) => String(q.query).includes('T000866941'))
      .reply(200, {
        results: {
          bindings: [
            {
              d: { value: 'http://id.nlm.nih.gov/mesh/D009203' },
              dLabel: { value: 'Myocardial Infarction' },
              tLabel: { value: 'Heart Attack' },
            },
          ],
        },
      });

    const out = await callFindEquivalent({ term: 'heart attack', target_terminologies: ['mesh'] });
    expect(out.results.mesh!.items[0]).toMatchObject({ code: 'D009203', match_score: 1, matched_label: 'Heart Attack' });
  });
  it('ranks the MeSH pool before cutting to limit (asthma: "Asthma", not "Anti-Asthmatic Agents")', async () => {
    // Live order of the MeSH "contains" lookup for "asthma" (2026-11-28).
    nock(MESH)
      .get('/mesh/lookup/descriptor')
      .query((q) => q.label === 'asthma' && Number(q.limit) >= 25)
      .reply(200, meshLookup([
        ['D018927', 'Anti-Asthmatic Agents'],
        ['D001249', 'Asthma'],
        ['D055963', 'Asthma, Aspirin-Induced'],
      ]));

    const out = await callFindEquivalent({ term: 'asthma', target_terminologies: ['mesh'], limit: 1 });
    expect(out.results.mesh?.items.map((i) => i.code)).toEqual(['D001249']);
    expect(out.results.mesh?.items[0].match_score).toBe(1);
  });
});
