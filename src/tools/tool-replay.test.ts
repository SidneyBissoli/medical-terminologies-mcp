/**
 * Layer 3 of the four-layer test plan: every case of
 * `src/test-support/tool-cases.ts` runs inside `npm test`, offline, against
 * the source's own recorded answer (`src/__fixtures__/tools/<id>.json[.gz]`,
 * written by `scripts/record-tool-fixtures.ts` — never by hand: a fixture
 * written from the parser's assumptions confirms the parser).
 *
 * Red here = OUR code changed what a tool answers to the same source bytes.
 * The live layer (`src/integration/tools-live.integration.test.ts`) runs the
 * same checks against the real sources.
 *
 * Since 2026-12-02 recording and replay come from the portfolio package
 * `@sbissoli/mcp-tool-tests` (swapping `globalThis.fetch`, no `nock`): replay
 * matches method + URL + body, fails on a request with no recording, and every
 * recorded interaction must be consumed — a leftover means the tool stopped
 * asking the source something it used to ask (re-record). The recordings were
 * converted offline from the old `nock` format, byte for byte. The WHO token
 * exchange is never recorded (it carries the client secret); replay answers it
 * with a fake token.
 *
 * Also since then, the SIZE gate: no replayed answer may exceed what the client
 * receives (`LIMITE_RESPOSTA_CARACTERES`, ~80k characters — Claude Code cuts MCP
 * output at ~25k tokens).
 */

import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LIMITE_RESPOSTA_CARACTERES, lerGravacao, reproduzirFetch } from '@sbissoli/mcp-tool-tests';
import '../register.js';
import { toolRegistry } from '../server-core.js';
import { cache } from '../utils/cache.js';
import { TOOL_CASES } from '../test-support/tool-cases.js';

const FIXTURE_DIR = join(process.cwd(), 'src', '__fixtures__', 'tools');
const WHO_TOKEN_HOST = 'icdaccessmanagement.who.int';

// The rate limiters still pace replayed calls: icd11_chapters makes 29 WHO
// requests at 5/s (~6 s), over vitest's 5 s default.
vi.setConfig({ testTimeout: 30_000 });

const saved = { id: process.env.WHO_CLIENT_ID, secret: process.env.WHO_CLIENT_SECRET };

beforeAll(() => {
  // The recordings never hold the token exchange; replay answers it with a fake.
  process.env.WHO_CLIENT_ID = 'replay';
  process.env.WHO_CLIENT_SECRET = 'replay';
});

afterAll(() => {
  // Assigning undefined to process.env stores the STRING "undefined".
  if (saved.id === undefined) delete process.env.WHO_CLIENT_ID;
  else process.env.WHO_CLIENT_ID = saved.id;
  if (saved.secret === undefined) delete process.env.WHO_CLIENT_SECRET;
  else process.env.WHO_CLIENT_SECRET = saved.secret;
});

/** In front of the replay: the WHO token exchange gets a fake token; everything else goes to the recording. */
function comTokenFalsoDaOms(): () => void {
  const replay = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes(WHO_TOKEN_HOST)) {
      return new Response(JSON.stringify({ access_token: 'replay', expires_in: 3600, token_type: 'Bearer' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return replay(input, init);
  }) as typeof fetch;
  return () => {
    globalThis.fetch = replay;
  };
}

describe('Layer 3 — every tool replayed against its recorded source answer', () => {
  for (const c of TOOL_CASES) {
    it(`${c.tool} — ${c.protects}`, async () => {
      const g = lerGravacao(join(FIXTURE_DIR, c.id));
      expect(g, `no recording — npx tsx scripts/record-tool-fixtures.ts ${c.id}`).toBeDefined();
      expect(g!.args, 'the case args changed since the recording — re-record').toEqual(c.args);

      cache.flush();
      const r = reproduzirFetch(g!.interacoes);
      const tirarToken = comTokenFalsoDaOms();
      let text = '';
      try {
        const res = await toolRegistry.getHandler(c.tool)!(c.args);
        text = (res.content ?? []).map((x) => (x.type === 'text' ? x.text : '')).join('\n');
        expect(res.isError, text.slice(0, 500)).toBeFalsy();
        c.check(res.structuredContent, text);
      } finally {
        tirarToken();
        r.parar();
      }
      expect(text.length, 'answer larger than the client receives — paginate, filter or trim').toBeLessThan(LIMITE_RESPOSTA_CARACTERES);
      expect(r.naoGravados, 'requests with no recording — the tool asks the source something else; re-record').toEqual([]);
      expect(r.pendentes(), 'recorded interactions the tool no longer makes — re-record').toEqual([]);
    });
  }
});
