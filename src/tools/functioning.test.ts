/**
 * compose_functioning — the conditions role keeps ICD-11 stem codes only.
 *
 * Until 4.3.0 it kept postcoordinated clusters: "climbing stairs" got five
 * ("PG50&XE3HC", "PA60&XE3HC", …), each with a null FHIR coding, because a
 * cluster is no single WHO entity (measured live 2026-11-28). harmonize_terms
 * already left them out; this pins the same rule here.
 */

import { describe, it, expect, vi } from 'vitest';

const MMS = 'http://id.who.int/icd/release/11/2026-01/mms';

vi.mock('../clients/who-client.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../clients/who-client.js')>();
  return {
    ...original,
    getWHOClient: () => ({
      searchICF: async () => ({ destinationEntities: [] }),
      search: async () => ({
        destinationEntities: [
          // Live shapes, 2026-11-28 ("climbing stairs").
          {
            theCode: 'PG50&XE3HC',
            title: 'Fall or jump of undetermined intent from stairs or steps',
            id: `${MMS}/1847586521 & ${MMS}/1021954298`,
            matchingPVs: [{ label: 'fell down stairs' }],
          },
          { theCode: '8C03.0/5A11', title: 'Stairs neuropathy cluster', id: `${MMS}/1 & ${MMS}/2` },
          { theCode: 'MB44.2', title: 'Difficulty in climbing stairs', id: `${MMS}/149933236` },
        ],
      }),
    }),
  };
});

vi.mock('../clients/nlm-client.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getNLMClient: () => ({ searchLOINC: async () => ({ totalCount: 0, items: [] }) }),
}));

const { toolRegistry } = await import('../server-core.js');
await import('./functioning.js');

describe('compose_functioning — conditions', () => {
  it('leaves postcoordinated clusters out, so every condition has a FHIR coding', async () => {
    const result = await toolRegistry.getHandler('compose_functioning')!({ term: 'climbing stairs', limit: 5 });
    const conditions = (result.structuredContent as {
      conditions: { items: Array<{ code: string; coding: unknown }> };
    }).conditions.items;
    expect(conditions.map((c) => c.code)).toEqual(['MB44.2']);
    expect(conditions.every((c) => c.coding !== null)).toBe(true);
  });
});
