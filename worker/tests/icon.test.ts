/**
 * The landing page declares /icon.png, and directories that read the server
 * favicon (the Claude Connectors Directory) ask the host for it. Until 4.2.0
 * no route served it: the custom domain answered 404 for /icon.png and
 * /favicon.ico (measured 2026-11-28), so the connector showed no icon.
 */

import { describe, expect, it } from "vitest";

import worker from "../src/index.js";
import { ICON_PNG_BASE64 } from "../src/icon.js";
import { landingResponse } from "../src/landing.js";
import type { Env } from "../src/types.js";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

function bytes(): Uint8Array {
  return Uint8Array.from(atob(ICON_PNG_BASE64), (c) => c.charCodeAt(0));
}

describe("server icon", () => {
  it("is a 256x256 PNG", () => {
    const b = bytes();
    expect([...b.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    // IHDR: width at offset 16, height at 20 (big-endian).
    expect(view.getUint32(16)).toBe(256);
    expect(view.getUint32(20)).toBe(256);
  });

  for (const path of ["/icon.png", "/favicon.ico"]) {
    it(`GET ${path} answers 200 image/png without auth`, async () => {
      const res = await worker.fetch(new Request(`https://medical.sidneybissoli.com${path}`), {} as Env, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/png");
      const body = new Uint8Array(await res.arrayBuffer());
      expect(body.byteLength).toBe(bytes().byteLength);
    });
  }

  it("is the icon the landing page declares", async () => {
    const html = await landingResponse().text();
    expect(html).toContain('<link rel="icon" href="/icon.png"');
  });
});
