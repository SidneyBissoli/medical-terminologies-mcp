/**
 * atc_classify — when RxClass does not classify the name as written.
 *
 * RxClass `byDrugName` answers nothing for "metformin 500 mg" and only the
 * combinations containing metformin for "metformin hydrochloride" (measured
 * 2026-11-28). Then the tool reads the classes of the active ingredient of
 * the best active RxNorm match and puts them first, saying so.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

let byName: Array<{ rxcui: string; drug_name: string; tty: string; atc_code: string; atc_name: string; atc_level_type: string }> = [];
const concepts: string[] = [];

vi.mock('../clients/rxnorm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getRxNormClient: () => ({
    getATCByDrugName: async () => byName,
    getApproximateMatch: async () => [
      { rxcui: '861007', rxaui: '', name: '', source: 'MMSL', score: 10, rank: 1 },
      { rxcui: '860974', rxaui: '', name: 'metformin hydrochloride 500 MG', source: 'RXNORM', score: 9, rank: 2 },
    ],
    getATCForConcept: async (rxcui: string) => {
      concepts.push(rxcui);
      return [{ rxcui: '6809', drug_name: 'metformin', tty: 'IN', atc_code: 'A10BA', atc_name: 'Biguanides', atc_level_type: 'ATC1-4' }];
    },
  }),
}));

const { toolRegistry } = await import('../server-core.js');
await import('./atc.js');
const classify = (drug_name: string) => toolRegistry.getHandler('atc_classify')!({ drug_name });
const text = (r: Awaited<ReturnType<typeof classify>>) => (r.content[0] as { text: string }).text;

describe('atc_classify', () => {
  beforeEach(() => {
    byName = [];
    concepts.length = 0;
  });

  it('a name with strength: classes of the best active match\'s ingredient, flagged', async () => {
    const r = await classify('metformin 500 mg');
    const s = r.structuredContent as { matches: Array<{ atc_code: string; drug_name: string }> };
    expect(s.matches).toEqual([expect.objectContaining({ atc_code: 'A10BA', drug_name: 'metformin' })]);
    expect(concepts).toEqual(['861007']);
    expect(text(r)).toMatch(/did not classify the name as written/);
  });

  it('only combinations by name: the ingredient\'s own class comes first, combinations kept', async () => {
    byName = [
      { rxcui: '1043562', drug_name: 'metformin / saxagliptin', tty: 'MIN', atc_code: 'A10BD', atc_name: 'Combinations', atc_level_type: 'ATC1-4' },
    ];
    const s = (await classify('metformin hydrochloride')).structuredContent as { matches: Array<{ atc_code: string }> };
    expect(s.matches.map((m) => m.atc_code)).toEqual(['A10BA', 'A10BD']);
  });

  it('a name RxClass classifies directly is left alone', async () => {
    byName = [
      { rxcui: '6809', drug_name: 'metformin', tty: 'IN', atc_code: 'A10BA', atc_name: 'Biguanides', atc_level_type: 'ATC1-4' },
    ];
    const r = await classify('metformin');
    expect(concepts).toEqual([]);
    expect(text(r)).not.toMatch(/did not classify/);
  });
});
