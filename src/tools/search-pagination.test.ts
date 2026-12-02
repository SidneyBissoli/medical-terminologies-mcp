/**
 * Pagination of the searches (owner's decision 2026-12-02, option C).
 *
 * Five searches take `offset` and answer `next_offset`: icd11_search and
 * icf_search (the WHO hands over the whole ranked list), rxnorm_search (RxNav
 * likewise), cid10_search (bundled) and loinc_search (Clinical Tables pages
 * itself with count/offset). mesh_search does not: the NLM lookup has no
 * offset and refuses limit > 50. The point of every test here is that the
 * pages of one query JOIN — no item lost, none repeated — and that the end is
 * said (next_offset null), not guessed.
 *
 * Real clients, `fetch` mocked per URL; the requests are recorded so the
 * LOINC test can read what was asked of the source.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallToolResult } from '@modelcontextprotocol/server';

process.env.WHO_CLIENT_ID = 'test-client';
process.env.WHO_CLIENT_SECRET = 'test-secret';

const { toolRegistry } = await import('../server-core.js');
await import('../register.js');
const { cache } = await import('../utils/cache.js');
const { LOINC_MAX_OFFSET, LOINCSearchParamsSchema, MeSHSearchParamsSchema } = await import('../types/index.js');

const call = async (tool: string, args: Record<string, unknown>): Promise<CallToolResult> =>
  toolRegistry.getHandler(tool)!(args);
const structured = <T = Record<string, unknown>>(r: CallToolResult): T => r.structuredContent as T;
const text = (r: CallToolResult): string => (r.content[0] as { text: string }).text;

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: new Headers({ 'content-type': 'application/json' }),
    text: async () => JSON.stringify(body),
    json: async () => body,
  } as unknown as Response;
}

const WHO = 'https://id.who.int/icd/release/11/2026-01';
/** 30 ranked WHO hits, codes X00..X29, in the order the WHO would rank them. */
const whoHits = (lin: 'mms' | 'icf') =>
  Array.from({ length: 30 }, (_, i) => ({
    id: `${WHO}/${lin}/${1000 + i}`,
    theCode: `X${String(i).padStart(2, '0')}`,
    title: `Hit ${i}`,
    score: 1 - i / 100,
    isLeaf: true,
    matchingPVs: [],
  }));

let requests: URL[] = [];
let loincTotal = 60;
/** The WHO's `resultChopped`: true on every recorded 50-entity answer. */
let whoChopped = false;
let approx: Array<{ rxcui: string; rxaui: string; name: string; source: string; score: string; rank: string }> = [];

beforeEach(() => {
  cache.flush();
  requests = [];
  loincTotal = 60;
  whoChopped = false;
  approx = [];
  global.fetch = vi.fn(async (input: string | URL | Request) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href);
    requests.push(url);
    if (url.hostname === 'icdaccessmanagement.who.int') {
      return jsonResponse({ access_token: 't', token_type: 'Bearer', expires_in: 3600 });
    }
    if (url.pathname.endsWith('/mms/search')) {
      return jsonResponse({ error: false, resultChopped: whoChopped, destinationEntities: whoHits('mms') });
    }
    if (url.pathname.endsWith('/icf/search')) {
      return jsonResponse({ error: false, resultChopped: whoChopped, destinationEntities: whoHits('icf') });
    }
    if (url.pathname.includes('loinc_items')) {
      // Clinical Tables: [total, codes, extra, display rows]; maxList = the
      // first page, count/offset = any page (the API's own pagination).
      const p = url.searchParams;
      const from = p.has('offset') ? Number(p.get('offset')) : 0;
      const size = Number(p.get('count') ?? p.get('maxList'));
      const codes = Array.from({ length: Math.max(0, Math.min(size, loincTotal - from)) }, (_, i) => `${from + i + 1}-0`);
      return jsonResponse([loincTotal, codes, null, codes.map((c) => [c, `Term ${c}`])]);
    }
    if (url.pathname.endsWith('/lookup/descriptor')) {
      // The NLM lookup: HTTP 400 above 50, as measured on 2026-12-02.
      const limit = Number(url.searchParams.get('limit'));
      if (limit > 50) return jsonResponse({ error: { limit: ['must be less than or equal to 50'] } }, 400);
      return jsonResponse(
        Array.from({ length: limit }, (_, i) => ({ resource: `http://id.nlm.nih.gov/mesh/D${String(i).padStart(6, '0')}`, label: `Heart ${i}` })),
      );
    }
    if (url.pathname.endsWith('/drugs.json')) return jsonResponse({ drugGroup: { name: null } });
    if (url.pathname.endsWith('/approximateTerm.json')) {
      return jsonResponse({ approximateGroup: { inputTerm: null, candidate: approx } });
    }
    return jsonResponse({});
  }) as unknown as typeof fetch;
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Reads every page of a search, following next_offset, and returns the codes in order. */
async function allPages(
  tool: string,
  args: Record<string, unknown>,
  codesOf: (s: Record<string, unknown>) => string[],
): Promise<{ codes: string[]; pages: number }> {
  const codes: string[] = [];
  let offset: number | null = 0;
  let pages = 0;
  while (offset !== null) {
    const r = await call(tool, { ...args, offset });
    expect(r.isError, text(r)).toBeFalsy();
    const s = structured(r);
    expect(s.offset).toBe(offset);
    codes.push(...codesOf(s));
    offset = s.next_offset as number | null;
    pages += 1;
    expect(pages).toBeLessThan(50);
  }
  return { codes, pages };
}

describe('icd11_search / icf_search — pages of the WHO ranking', () => {
  for (const [tool, lin] of [['icd11_search', 'mms'], ['icf_search', 'icf']] as const) {
    it(`${tool}: the pages join into the whole ranking, in order, and the last says so`, async () => {
      const codesOf = (s: Record<string, unknown>) => (s.entities as Array<{ code: string }>).map((e) => e.code);
      const { codes, pages } = await allPages(tool, { query: 'x', max_results: 7 }, codesOf);
      expect(codes).toEqual(whoHits(lin).map((h) => h.theCode));
      expect(pages).toBe(5); // 7+7+7+7+2
    });

    it(`${tool}: a page in the middle says where the next one starts, in both channels`, async () => {
      const r = await call(tool, { query: 'x', max_results: 10, offset: 10 });
      expect(structured(r)).toMatchObject({ total_count: 30, offset: 10, next_offset: 20 });
      expect(text(r)).toContain('showing 11–20');
      expect(text(r)).toContain('`offset: 20`');
      expect(text(r)).toMatch(/^11\. \*\*X10\*\*/m); // numbering continues across pages
    });

    it(`${tool}: an offset past the end is not "no results"`, async () => {
      const r = await call(tool, { query: 'x', offset: 30 });
      expect(structured(r)).toMatchObject({ total_count: 30, offset: 30, next_offset: null });
      expect(text(r)).toContain('matched 30');
      expect(text(r)).not.toContain('No results found');
    });

    it(`${tool}: a complete list says so (result_chopped false, no "+")`, async () => {
      const r = await call(tool, { query: 'x', max_results: 5 });
      expect(structured(r).result_chopped).toBe(false);
      expect(text(r)).toContain('Found 30 results');
      expect(text(r)).not.toContain('cut this search');
    });

    it(`${tool}: a list the WHO cut is a floor, and the last page does not pass for the end of the matches`, async () => {
      whoChopped = true;
      const first = await call(tool, { query: 'x', max_results: 10 });
      expect(structured(first)).toMatchObject({ total_count: 30, result_chopped: true, next_offset: 10 });
      expect(text(first)).toContain('Found 30+ results');
      expect(text(first)).toContain('cut this search at 30');
      const last = await call(tool, { query: 'x', max_results: 10, offset: 20 });
      expect(structured(last)).toMatchObject({ result_chopped: true, next_offset: null });
      expect(text(last)).toContain('more match than these');
    });
  }
});

describe('cid10_search — pages of the bundled dataset', () => {
  it('the pages join into the result of one large call', async () => {
    const codesOf = (s: Record<string, unknown>) => (s.hits as Array<{ code: string }>).map((h) => h.code);
    const whole = structured(await call('cid10_search', { query: 'diabetes', max_results: 100 }));
    expect(whole.total_count as number).toBeGreaterThan(20);
    expect(whole.total_count as number).toBeLessThanOrEqual(100);
    const { codes } = await allPages('cid10_search', { query: 'diabetes', max_results: 6 }, codesOf);
    expect(codes).toEqual(codesOf(whole));
    expect(whole.next_offset).toBeNull();
  });

  it('says the next page in Portuguese, and an offset past the end is not "nenhum código"', async () => {
    const r = await call('cid10_search', { query: 'diabetes', max_results: 5 });
    expect(structured(r)).toMatchObject({ offset: 0, next_offset: 5 });
    expect(text(r)).toContain('Próxima página');
    const past = await call('cid10_search', { query: 'diabetes', offset: 5000 });
    expect(structured(past)).toMatchObject({ shown_count: 0, next_offset: null });
    expect(text(past)).not.toContain('Nenhum código CID-10 encontrado');
    expect(text(past)).toContain('deslocamento');
  });
});

describe('loinc_search — the source pages itself', () => {
  const loincRequests = () => requests.filter((u) => u.pathname.includes('loinc_items'));

  it('the first page keeps maxList (the request every caller makes); later pages ask count/offset', async () => {
    await call('loinc_search', { query: 'glucose', max_results: 25 });
    await call('loinc_search', { query: 'glucose', max_results: 25, offset: 25 });
    const [first, second] = loincRequests();
    expect(first.searchParams.get('maxList')).toBe('25');
    expect(first.searchParams.has('offset')).toBe(false);
    expect(second.searchParams.has('maxList')).toBe(false);
    expect(second.searchParams.get('count')).toBe('25');
    expect(second.searchParams.get('offset')).toBe('25');
  });

  it('the pages join, and the last one has no next', async () => {
    const codesOf = (s: Record<string, unknown>) => (s.items as Array<{ loinc_num: string }>).map((i) => i.loinc_num);
    const { codes, pages } = await allPages('loinc_search', { query: 'glucose', max_results: 25 }, codesOf);
    expect(codes).toEqual(Array.from({ length: 60 }, (_, i) => `${i + 1}-0`));
    expect(pages).toBe(3);
  });

  it('past the 7,500 the source serves, there is no next page and the text says why', async () => {
    loincTotal = 9000;
    const r = await call('loinc_search', { query: 'blood', max_results: 100, offset: LOINC_MAX_OFFSET });
    expect(structured(r)).toMatchObject({ total_count: 9000, shown_count: 100, next_offset: null });
    expect(text(r)).toContain('only the first 7500');
    expect(LOINCSearchParamsSchema.safeParse({ query: 'blood', offset: LOINC_MAX_OFFSET + 1 }).success).toBe(false);
  });
});

describe('rxnorm_search — approximate fallback', () => {
  it('asks the same pool on every page and keeps each RxCUI once, at its best rank', async () => {
    // "metfromin 500" as RxNav answered on 2026-12-02: one RxCUI per atom.
    approx = [
      ...Array.from({ length: 8 }, (_, i) => ({ rxcui: '6762', rxaui: `a${i}`, name: 'metformin', source: 'RXNORM', score: '9', rank: '1' })),
      { rxcui: '861007', rxaui: 'b', name: 'metformin hydrochloride 500 MG Oral Tablet', source: 'RXNORM', score: '8', rank: '2' },
      { rxcui: '6762', rxaui: 'c', name: 'metformin', source: 'MMSL', score: '7', rank: '3' },
      { rxcui: '860974', rxaui: 'd', name: 'metformin hydrochloride 500 MG', source: 'RXNORM', score: '7', rank: '3' },
    ];
    const first = structured(await call('rxnorm_search', { query: 'metfromin 500', max_results: 2 }));
    expect(first).toMatchObject({ total_count: 3, next_offset: 2 });
    expect((first.drugs as Array<{ rxcui: string }>).map((d) => d.rxcui)).toEqual(['6762', '861007']);
    const second = structured(await call('rxnorm_search', { query: 'metfromin 500', max_results: 2, offset: 2 }));
    expect((second.drugs as Array<{ rxcui: string }>).map((d) => d.rxcui)).toEqual(['860974']);
    expect(second.next_offset).toBeNull();
    const pools = requests
      .filter((u) => u.pathname.endsWith('/approximateTerm.json'))
      .map((u) => u.searchParams.get('maxEntries'));
    expect(pools.length).toBeGreaterThan(0);
    expect(new Set(pools)).toEqual(new Set(['100']));
  });
});

describe('mesh_search — no pagination, and the ceiling the source enforces', () => {
  it('max_results above 50 asks the source for 50 and says so, instead of failing with its 400', async () => {
    const r = await call('mesh_search', { query: 'heart', max_results: 80 });
    expect(r.isError, text(r)).toBeFalsy();
    expect(structured(r).total_count).toBe(50);
    expect(text(r)).toContain('at most 50');
    const asked = requests.filter((u) => u.pathname.endsWith('/lookup/descriptor')).map((u) => u.searchParams.get('limit'));
    expect(asked).toEqual(['50']);
  });

  it('at or below 50 nothing changes and nothing is said', async () => {
    const r = await call('mesh_search', { query: 'heart', max_results: 50 });
    expect(structured(r).total_count).toBe(50);
    expect(text(r)).not.toContain('at most 50');
  });

  it('offset is not accepted: there is no next page to ask for', () => {
    expect(MeSHSearchParamsSchema.safeParse({ query: 'heart', max_results: 100 }).success).toBe(true);
    expect(MeSHSearchParamsSchema.safeParse({ query: 'heart', offset: 25 }).success).toBe(false);
  });
});
