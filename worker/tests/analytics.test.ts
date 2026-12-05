/**
 * Telemetria no Analytics Engine (src/analytics.ts): marcação da requisição
 * (país/AS/self) e coalescência do par tool_call/tool_error numa linha só.
 */

import { describe, expect, it } from "vitest";

import { SELF_HEADER, tagRequest, withAnalytics, type RequestTag } from "../src/analytics.js";
import type { RecordUsage, UsageKind } from "../src/usage-core.js";

interface DataPoint {
  indexes?: string[];
  blobs?: string[];
  doubles?: number[];
}

function fakeDataset(): { points: DataPoint[]; dataset: AnalyticsEngineDataset } {
  const points: DataPoint[] = [];
  return {
    points,
    dataset: {
      writeDataPoint: (p?: unknown) => {
        points.push(p as DataPoint);
      },
    } as AnalyticsEngineDataset,
  };
}

function makeRequest(headers: Record<string, string> = {}, cf?: Record<string, unknown>): Request {
  const req = new Request("https://example.com/mcp", { headers });
  if (cf) Object.defineProperty(req, "cf", { value: cf });
  return req;
}

const TAG: RequestTag = { self: false, country: "BR", asOrg: "Claro NXT", sessao: "" };

/** Espera os microtasks pendentes (flush do "ok") rodarem. */
const microtasks = () => Promise.resolve();

describe("tagRequest", () => {
  it("extrai país e organização do AS de request.cf", () => {
    const tag = tagRequest(makeRequest({}, { country: "US", asOrganization: "Anthropic" }));
    expect(tag).toEqual({ self: false, country: "US", asOrg: "Anthropic", sessao: "" });
  });

  it("sem request.cf (dev local), país e AS ficam vazios", () => {
    expect(tagRequest(makeRequest())).toEqual({ self: false, country: "", asOrg: "", sessao: "" });
  });

  it("marca self somente quando o header bate com o secret", () => {
    expect(tagRequest(makeRequest({ [SELF_HEADER]: "s3cr3t" }), "s3cr3t").self).toBe(true);
    expect(tagRequest(makeRequest({ [SELF_HEADER]: "errado" }), "s3cr3t").self).toBe(false);
    expect(tagRequest(makeRequest(), "s3cr3t").self).toBe(false);
  });

  it("sem secret configurado, nunca marca self", () => {
    expect(tagRequest(makeRequest({ [SELF_HEADER]: "qualquer" })).self).toBe(false);
  });
});

describe("withAnalytics", () => {
  it("sem binding, devolve o registrador original intacto", () => {
    const record: RecordUsage = () => {};
    expect(withAnalytics(record, undefined, TAG)).toBe(record);
  });

  it("tool_call sem tool_error vira UMA linha ok após o microtask", async () => {
    const { points, dataset } = fakeDataset();
    const record = withAnalytics(() => {}, dataset, TAG);
    record("tool_call", "ibge_estados");
    expect(points).toHaveLength(0); // ainda bufferizada
    await microtasks();
    expect(points).toHaveLength(1);
    expect(points[0]!).toEqual({
      indexes: ["ibge_estados"],
      blobs: ["ibge_estados", "ok", "", "", "BR", "Claro NXT", "", "", "", "", ""],
      doubles: [0, 0, 0, 0, 0],
    });
  });

  it("par tool_call+tool_error síncrono vira UMA linha error", async () => {
    const { points, dataset } = fakeDataset();
    const record = withAnalytics(() => {}, dataset, TAG);
    record("tool_call", "ibge_sidra");
    record("tool_error", "ibge_sidra");
    await microtasks();
    expect(points).toHaveLength(1);
    expect(points[0]!.blobs?.[1]).toBe("error");
    expect(points[0]!.doubles).toEqual([1, 0, 0, 0, 0]);
  });

  it("chamadas sucessivas (ok, error, ok) geram uma linha cada", async () => {
    const { points, dataset } = fakeDataset();
    const record = withAnalytics(() => {}, dataset, TAG);
    record("tool_call", "a");
    await microtasks();
    record("tool_call", "b");
    record("tool_error", "b");
    record("tool_call", "c");
    await microtasks();
    expect(points.map((p) => [p.blobs?.[0], p.blobs?.[1]])).toEqual([
      ["a", "ok"],
      ["b", "error"],
      ["c", "ok"],
    ]);
  });

  it("grava self em blob4 quando a requisição é do dono", async () => {
    const { points, dataset } = fakeDataset();
    const record = withAnalytics(() => {}, dataset, { self: true, country: "US", asOrg: "Anthropic", sessao: "" });
    record("tool_call", "ibge_estados");
    await microtasks();
    expect(points[0]!.blobs).toEqual(["ibge_estados", "ok", "", "self", "US", "Anthropic", "", "", "", "", ""]);
  });

  it("repassa todos os eventos ao registrador original", () => {
    const seen: [UsageKind, string | undefined][] = [];
    const { dataset } = fakeDataset();
    const record = withAnalytics((kind, name) => seen.push([kind, name]), dataset, TAG);
    record("request", "/mcp");
    record("tool_call", "x");
    record("tool_error", "x");
    expect(seen).toEqual([
      ["request", "/mcp"],
      ["tool_call", "x"],
      ["tool_error", "x"],
    ]);
  });

  it("falha do writeDataPoint não derruba nem o registro de uso", async () => {
    const boom = {
      writeDataPoint: () => {
        throw new Error("AE indisponível");
      },
    } as AnalyticsEngineDataset;
    const seen: [UsageKind, string | undefined][] = [];
    const record = withAnalytics((kind, name) => seen.push([kind, name]), boom, TAG);
    record("tool_call", "x");
    await microtasks();
    expect(seen).toEqual([["tool_call", "x"]]);
  });
});

describe("colunas de obtenção (blob11/double4/double5, contrato 2.0 tempo 1)", () => {
  const OBTENCAO = {
    requests: 2,
    attempts: 4,
    anomalies: [
      { kind: "http_5xx", count: 1 },
      { kind: "timeout", count: 1 },
    ],
  };

  it("chamada que foi à origem grava a medição real nas posições fixas", async () => {
    const { points, dataset } = fakeDataset();
    const record = withAnalytics(() => {}, dataset, TAG);
    record("tool_call", "rxnorm_search", { params: "query", classe: "", obtencao: OBTENCAO });
    await microtasks();
    expect(points).toHaveLength(1);
    expect(points[0]!.blobs).toHaveLength(11);
    expect(points[0]!.blobs?.[10]).toBe("timeout:1,http_5xx:1"); // ordem do vocabulário, não a de chegada
    expect(points[0]!.doubles).toEqual([0, 0, 0, 2, 4]);
  });

  it("no par de erro, a medição acompanha a linha error", async () => {
    const { points, dataset } = fakeDataset();
    const record = withAnalytics(() => {}, dataset, TAG);
    const obtencao = { requests: 1, attempts: 3, anomalies: [{ kind: "http_5xx", count: 3 }] };
    record("tool_call", "rxnorm_search", { params: "query", classe: "", obtencao });
    record("tool_error", "rxnorm_search", { params: "query", classe: "fonte", obtencao });
    await microtasks();
    expect(points).toHaveLength(1);
    expect(points[0]!.blobs?.[1]).toBe("error");
    expect(points[0]!.blobs?.[10]).toBe("http_5xx:3");
    expect(points[0]!.doubles).toEqual([1, 0, 0, 1, 3]);
  });

  it("chamada sem ida à origem (obtencao null ou ausente) grava \"\", 0, 0", async () => {
    const { points, dataset } = fakeDataset();
    const record = withAnalytics(() => {}, dataset, TAG);
    record("tool_call", "cid10_lookup", { params: "code", classe: "", obtencao: null });
    await microtasks();
    record("tool_call", "cid10_search", { params: "query", classe: "" });
    await microtasks();
    for (const p of points) {
      expect(p.blobs?.[10]).toBe("");
      expect(p.doubles).toEqual([0, 0, 0, 0, 0]);
    }
    expect(points).toHaveLength(2);
  });
});
