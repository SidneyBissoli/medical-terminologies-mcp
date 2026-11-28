/**
 * icd11_postcoordination reads the axes from the MMS entity's
 * `postcoordinationScale` (ICD-API swagger v2, PostcoordinationScaleInfo,
 * read 2026-11-28). Until 4.2.0 it asked a `/codeinfo/{code}/postcoordination`
 * endpoint that does not exist and every stem answered with no axes; the
 * string flags were also read as booleans ("false" → required).
 */

import { describe, it, expect, vi } from 'vitest';

const getPostcoordination = vi.fn();
vi.mock('../clients/who-client.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../clients/who-client.js')>();
  return {
    ...original,
    getWHOClient: () => ({ getPostcoordination }),
  };
});

import { toolRegistry } from '../server-core.js';
import './icd11.js';

const handler = toolRegistry.getHandler('icd11_postcoordination')!;

describe('icd11_postcoordination — WHO string flags', () => {
  it('reads "true"/"false" and the AllowAlways/NotAllowed/AllowedExceptFromSameBlock values', async () => {
    getPostcoordination.mockResolvedValueOnce({
      '@context': '',
      '@id': 'http://id.who.int/icd/release/11/2026-01/mms/1',
      postcoordinationScale: [
        {
          axisName: 'http://id.who.int/icd/schema/laterality',
          requiredPostcoordination: 'false',
          allowMultipleValues: 'NotAllowed',
          scaleEntity: ['http://id.who.int/icd/release/11/2026-01/mms/a'],
        },
        {
          axisName: 'http://id.who.int/icd/schema/specificAnatomy',
          requiredPostcoordination: 'true',
          allowMultipleValues: 'AllowAlways',
          scaleEntity: ['x', 'y'],
        },
        {
          axisName: 'http://id.who.int/icd/schema/hasCausingCondition',
          requiredPostcoordination: 'false',
          allowMultipleValues: 'AllowedExceptFromSameBlock',
        },
      ],
    });

    const result = await handler({ code: 'NC72.2' });
    const s = result.structuredContent as {
      axes: Array<{ axis_name: string; required: boolean; allow_multiple: boolean; value_count: number | null }>;
    };
    expect(s.axes).toEqual([
      { axis_name: 'http://id.who.int/icd/schema/laterality', required: false, allow_multiple: false, value_count: 1 },
      { axis_name: 'http://id.who.int/icd/schema/specificAnatomy', required: true, allow_multiple: true, value_count: 2 },
      { axis_name: 'http://id.who.int/icd/schema/hasCausingCondition', required: false, allow_multiple: true, value_count: null },
    ]);
    const block = result.content[0];
    if (block.type !== 'text') throw new Error('unreachable');
    expect(block.text).toContain('### laterality (Optional)');
    expect(block.text).toContain('### specific anatomy (Required)');
  });

  it('answers an empty axes list when the entity has no postcoordinationScale', async () => {
    getPostcoordination.mockResolvedValueOnce({ '@context': '', '@id': 'x' });
    const result = await handler({ code: 'BA00' });
    expect((result.structuredContent as { axes: unknown[] }).axes).toEqual([]);
  });
});
