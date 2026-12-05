/**
 * The retrieval measurement reaches the TELEMETRY recorder (5.0.0, contract
 * 2.0 step 1) — and the answer does not change.
 *
 * The recorder runs AFTER the dispatcher's `withUpstreamCalls` scope has
 * closed, so the measurement has to be captured inside it and carried in
 * `FormaDaChamada.obtencao`. The Worker turns it into blob11/double4/double5
 * (worker/src/analytics.ts, `colunasDeObtencao`). The test drives the whole
 * path — stubbed fetch, HttpClient, client, handler, the `registerAll` hook —
 * because the loss would happen at the seam between scope and recorder.
 */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport, McpServer } from '@modelcontextprotocol/server';
import { registerAll, type FormaDaChamada } from './register.js';
import { cache } from './utils/cache.js';
import { upstreamIo } from './utils/upstream.js';

const DRUGS = readFileSync(new URL('./__fixtures__/rxnorm/drugs-metformin.json', import.meta.url), 'utf8');

async function chamar(tool: string, args: Record<string, unknown>) {
  const formas: { kind: string; forma?: FormaDaChamada }[] = [];
  const server = new McpServer({ name: 'telemetria-obtencao', version: '0.0.0' });
  registerAll(server, (kind, _name, forma) => {
    formas.push({ kind, forma });
  });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'telemetria-obtencao', version: '1.0.0' });
  await Promise.all([server.connect(st), client.connect(ct)]);
  const result = await client.callTool({ name: tool, arguments: args });
  return { result, formas };
}

beforeEach(() => {
  cache.flush();
  vi.spyOn(upstreamIo, 'sleep').mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the retrieval measurement goes to the recorder, not to a new place in the answer', () => {
  it('a call that reached the origin (503, then 200) carries the real count', async () => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n += 1;
        if (n === 1) return new Response('busy', { status: 503 });
        return new Response(DRUGS, { status: 200, headers: { 'content-type': 'application/json' } });
      }),
    );
    const { result, formas } = await chamar('rxnorm_search', { query: 'metformin' });
    expect(result.isError).not.toBe(true);
    expect(formas.map((f) => f.kind)).toEqual(['tool_call']);
    expect(formas[0]!.forma!.obtencao).toEqual({
      requests: 1,
      attempts: 2,
      anomalies: [{ kind: 'http_5xx', count: 1 }],
    });

    // Step 1: the wire does not change — `retrieval` is still in the block.
    const sc = result.structuredContent as { provenance: { retrieval: unknown } };
    expect(sc.provenance.retrieval).toEqual({
      requests: 1,
      attempts: 2,
      anomalies: [{ kind: 'http_5xx', count: 1 }],
      unstable: true,
    });
  });

  it('a call without a trip (bundled CID-10) carries null — "", 0, 0 on the row', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { result, formas } = await chamar('cid10_lookup', { code: 'E11' });
    expect(result.isError).not.toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(formas[0]!.forma!.obtencao).toBeNull();
    const sc = result.structuredContent as { provenance: Record<string, unknown> };
    expect(sc.provenance).toHaveProperty('retrieval', null);
  });

  it('a call that failed at the origin still carries what it spent', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    const { result, formas } = await chamar('rxnorm_search', { query: 'aspirin' });
    expect(result.isError).toBe(true);
    expect(formas.map((f) => f.kind)).toEqual(['tool_call', 'tool_error']);
    for (const f of formas) {
      expect(f.forma!.obtencao).toEqual({
        requests: 1,
        attempts: 3,
        anomalies: [{ kind: 'http_5xx', count: 3 }],
      });
    }
  });
});
