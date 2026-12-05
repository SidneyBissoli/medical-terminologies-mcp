/**
 * Telemetria de tool calls no Analytics Engine — uma linha por chamada, com o
 * contexto da REQUISIÇÃO que o UsageTracker não tem: país, organização do AS
 * (egress de plataformas de IA aparece como a rede delas, ex.: Anthropic/
 * Google Cloud) e o marcador de uso próprio (header secreto configurado só nos
 * clientes MCP do dono — único jeito de separar o uso do dono quando ele chega
 * por conectores hospedados, que egressam de servidores da plataforma).
 *
 * Esquema de blobs CONSISTENTE com o senado-br-mcp-cloudflare (instrument.ts):
 *   index1 = tool | blob1 = tool | blob2 = "ok"/"error" | blob3 = classe de
 *   cache (não medida neste worker — vazio) | blob4 = "self"/"" | blob5 = país
 *   | blob6 = organização do AS | blob7 = classe do erro | blob8 = NOMES dos
 *   parâmetros | blob9 = sessão (id emitido no initialize) |
 *   blob10 = cliente (clientInfo.name, só na linha do initialize) |
 *   blob11 = anomalias de obtenção ("http_5xx:2,timeout:1"; "" sem anomalia) |
 *   double1 = flag de erro | double2, double3 = 0 (cache — só o senado mede) |
 *   double4 = idas distintas à origem | double5 = tentativas somadas.
 *
 * blob11/double4/double5 (desde a 4.7.0, contrato de proveniência 2.0, tempo
 * 1): a DIFICULDADE de obtenção é do construtor, não do usuário — sai da
 * resposta no tempo 2 e vive aqui, nas posições fixas do portfólio
 * (`colunasDeObtencao` de @sbissoli/mcp-telemetry). A medição é a da chamada
 * inteira (todas as origens, o token OAuth da OMS incluído), capturada pelo
 * `handle` do registerAll ainda dentro do escopo dos coletores e entregue aqui
 * em `forma.obtencao`. Chamada que não foi à origem (cache, dado embarcado) e
 * linha de PROTOCOLO gravam "", 0, 0 — "não medido", nunca 1/1 inventado.
 *
 * Privacidade: nome da tool, desfecho, contexto de rede agregável e, desde
 * 2026-09-10, a FORMA da chamada — nomes de parâmetro (que são o esquema
 * publicado) e uma classe de erro de vocabulário fechado. Nunca os VALORES dos
 * argumentos, nunca resultados, IP ou conteúdo de consulta. A razão da linha
 * está em src/call-shape.ts.
 *
 * A escrita pega carona no hook `record` do registerAll, que emite SEMPRE
 * `tool_call` e, sincronamente em seguida (mesmo bloco try/finally), o
 * `tool_error` quando a chamada falhou. `withAnalytics` coalesce o par numa
 * linha só: bufferiza no `tool_call` e descarrega via microtask ("ok") ou no
 * `tool_error` síncrono ("error"). O par é atômico no event loop, então não há
 * risco de interlevar chamadas concorrentes.
 *
 * Métodos de PROTOCOLO (`initialize`, `tools/list`, `notifications/*`...) não
 * passam pelo hook: são gravados na camada HTTP, a partir do corpo JSON-RPC,
 * por `recordProtocolMethods` (chamada em src/index.ts) — ver o comentário dela.
 *
 * `writeDataPoint` é síncrono e fire-and-forget no runtime — telemetria nunca
 * entra no caminho crítico; qualquer falha é engolida.
 */

import { colunasDeObtencao, type ObtencaoMedida } from "@sbissoli/mcp-telemetry";

import { resolveDesfecho, type Desfecho } from "./envelope.js";
import type { RecordUsage } from "./usage-core.js";

/** Header que os clientes MCP do dono enviam (valor = secret SELF_MARKER). */
export const SELF_HEADER = "x-mcp-self";

/**
 * Rota privada do dono: mesma superficie, mesmo resultado, outro ENDERECO.
 *
 * O marcador por header so funciona em cliente que aceita header custom, e o
 * conector do claude.ai nao aceita — e e por ele que o dono mais usa os
 * proprios servidores. Medido em 28/08/2026: o header pegava UMA chamada por
 * produto por semana; todo o resto do uso proprio saia dos servidores da
 * Anthropic, indistinguivel de terceiro, inflando a adocao.
 *
 * O conector nao manda header, mas aponta para qualquer URL. Entao a
 * separacao vem da ROTA: chamada que chega aqui e uso proprio por construcao.
 *
 * O caminho e adivinhavel de proposito (o dono precisa cola-lo em varios
 * clientes). O risco e um varredor cair aqui e ser contado como dono: sujeira
 * no balde do uso proprio, nao vazamento — a rota serve o mesmo conteudo
 * publico. Detectavel olhando pais/AS das chamadas marcadas.
 */
export const SELF_ROUTE = "/mcp/uso-proprio";

/** Contexto de uma requisição HTTP, calculado uma vez no fetch do Worker. */
export interface RequestTag {
  self: boolean;
  country: string;
  asOrg: string;
  /** Id de sessão (blob9): emitido no initialize, lido do cabeçalho depois; "" sem sessão. */
  sessao: string;
}

/** Extrai país/AS do request.cf e compara o header secreto de uso próprio. */
export function tagRequest(request: Request, selfSecret?: string, sessao = ""): RequestTag {
  const cf = (request as { cf?: IncomingRequestCfProperties }).cf;
  return {
    self:
      (!!selfSecret && request.headers.get(SELF_HEADER) === selfSecret) ||
      new URL(request.url).pathname === SELF_ROUTE,
    country: typeof cf?.country === "string" ? cf.country : "",
    asOrg: typeof cf?.asOrganization === "string" ? cf.asOrganization : "",
    sessao,
  };
}

/**
 * Envolve o registrador de uso: repassa todo evento ao UsageTracker e, para o
 * par tool_call/tool_error, grava UMA linha no Analytics Engine. Sem binding
 * (dev local/testes), devolve o registrador original intacto.
 *
 * `gravados` é o RECIBO desta requisição: quantas linhas o hook escreveu para
 * cada nome de ferramenta. É por ele que `recordProtocolMethods` sabe o que já
 * foi contado — ver a nota sobre a reconciliação em protocolMessagesFromBody.
 * É uma CONTAGEM e não um conjunto de propósito: num lote com duas chamadas à
 * mesma ferramenta, onde uma roda e a outra é recusada pelo esquema, o conjunto
 * suprimiria as duas e a recusa voltaria a ser invisível.
 */
export function withAnalytics(
  record: RecordUsage,
  analytics: AnalyticsEngineDataset | undefined,
  tag: RequestTag,
  gravados?: Map<string, number>,
): RecordUsage {
  if (!analytics) return record;

  let pending: { name: string; params: string; obtencao: ObtencaoMedida | null } | null = null;
  const anota = (name: string) => {
    if (gravados) gravados.set(name, (gravados.get(name) ?? 0) + 1);
  };
  const flushOk = () => {
    if (pending !== null) {
      const { name, params, obtencao } = pending;
      pending = null;
      writeToolCall(analytics, name, false, tag, "", params, "", obtencao);
      anota(name);
    }
  };

  return (kind, name, forma) => {
    if (kind === "tool_call" && name) {
      flushOk(); // segurança: nunca deve haver pendente aqui (par é atômico)
      pending = { name, params: forma?.params ?? "", obtencao: forma?.obtencao ?? null };
      queueMicrotask(flushOk); // nenhum tool_error síncrono seguiu → foi "ok"
    } else if (kind === "tool_error" && name && pending !== null && pending.name === name) {
      const params = forma?.params || pending.params;
      const obtencao = forma?.obtencao ?? pending.obtencao;
      pending = null;
      writeToolCall(analytics, name, true, tag, forma?.classe ?? "", params, "", obtencao);
      anota(name);
    }
    record(kind, name, forma);
  };
}

function writeToolCall(
  analytics: AnalyticsEngineDataset,
  name: string,
  isError: boolean,
  tag: RequestTag,
  errorClass = "",
  params = "",
  cliente = "",
  obtencao: ObtencaoMedida | null = null,
): void {
  try {
    const o = colunasDeObtencao(obtencao);
    analytics.writeDataPoint({
      // Índice de baixa cardinalidade → GROUP BY barato no SQL do AE.
      indexes: [name],
      blobs: [
        name,
        isError ? "error" : "ok",
        "", // classe de cache — só o senado mede por chamada
        tag.self ? "self" : "",
        tag.country,
        tag.asOrg,
        errorClass,
        params,
        tag.sessao,
        cliente,
        o.anomalias, // blob11
      ],
      // double2/double3 (cache) não são medidos aqui: 0; double4/5 = idas/tentativas.
      doubles: [isError ? 1 : 0, 0, 0, o.idas, o.tentativas],
    });
  } catch {
    // Falha de telemetria nunca quebra nem atrasa a resposta de uma tool.
  }
}

/**
 * Métodos de PROTOCOLO, gravados na camada HTTP.
 *
 * O hook `record` só vê `tools/call`: é o registerAll quem o emite, de dentro
 * da tool. `initialize`, `tools/list`, `notifications/*`, `ping` e o que mais
 * o cliente mande (`server/discover`, por exemplo) atravessam o transporte sem
 * tocar hook nenhum — e são eles que contam o FUNIL DE SESSÃO: quantos
 * `initialize` viram chamada de ferramenta de verdade, que é o que separa
 * "acharam o servidor" de "usaram o servidor". Medido em 2026-09-10: só o
 * sih-br-mcp os gravava (178 das 285 linhas dele), porque lá o Worker é um
 * proxy que lê o corpo JSON-RPC antes de encaminhar. Aqui o servidor roda
 * dentro do Worker, e o corpo vem de uma CÓPIA tirada antes de o handler
 * consumir o stream (src/index.ts).
 *
 * Mesmo esquema de blobs, com o método no lugar do nome da tool — igual ao
 * sih. O painel separa os dois pelo nome (`metodo_de_protocolo`).
 *
 * O que entra:
 *  - todo método que não é `tools/call` → uma linha;
 *  - `tools/call` que o hook NÃO gravou → uma linha, pelo nome da tool;
 *  - lote JSON-RPC (array) → uma linha por item; item sem `method` (resposta
 *    do cliente, corpo que não é JSON) → nada.
 *
 * A RECONCILIAÇÃO — o defeito que este arquivo carregava até 24/09/2026.
 *
 * Aqui estava `if (status < 400) continue; // o hook de tools já gravou esta`:
 * a reconciliação era por STATUS HTTP, e supunha que 200 implica hook gravado.
 * Só que o hook mora DENTRO da tool. Quando a tool não chega a rodar — recusa
 * de esquema do zod, que o SDK responde antes do handler —, ninguém grava, e o
 * `continue` fechava a única outra porta. Medido na produção: a recusa sai HTTP
 * 200, então a chamada não era contada nem como chamada nem como erro. Não era
 * número errado; era número AUSENTE.
 *
 * Agora a reconciliação é por NOME, contra o recibo que o próprio hook deixou
 * (`gravados`, preenchido por withAnalytics). Cada `tools/call` do pedido
 * consome uma unidade do recibo daquele nome; quando não há o que consumir, a
 * linha é escrita aqui. Isso é correto nos dois sentidos: nunca conta duas
 * vezes (se o hook gravou, o recibo existe) e nunca deixa de contar (se o hook
 * não gravou, não há recibo). O status HTTP sai da reconciliação e fica só onde
 * sempre devia estar: como critério de RESERVA do desfecho.
 *
 * O DESFECHO vem do ENVELOPE da resposta (src/envelope.ts), casado por `id`
 * JSON-RPC — não mais do HTTP. Com isso cai junto a LIMITAÇÃO que este
 * comentário declarava: erro JSON-RPC dentro de um 200 saía como "ok". A classe
 * do erro tem de vir do envelope também: deduzir "não foi gravado, logo
 * `contrato`" acertaria a recusa de esquema e erraria o −32603, que é `defeito`
 * e é bug nosso.
 *
 * Só no Analytics Engine: o UsageTracker (/metrics) continua contando tools.
 */

/** Uma mensagem do PEDIDO que vira linha: o nome gravado e o `id` que a liga à resposta. */
export interface MensagemDoPedido {
  /** O método, ou o nome da tool quando é `tools/call`. */
  nome: string;
  /** `id` JSON-RPC como texto; "" na notificação, que não tem resposta. */
  id: string;
}

/**
 * As mensagens do corpo que ainda precisam de linha, já descontado o recibo.
 *
 * `gravados` é CONSUMIDO (decrementado) durante a varredura — quem chamar duas
 * vezes com o mesmo mapa escreve duas vezes. Chamar sem ele significa "o hook
 * não gravou nada", que é o que vale quando não há binding de Analytics.
 */
export function protocolMessagesFromBody(
  body: unknown,
  gravados?: Map<string, number>,
): MensagemDoPedido[] {
  const itens = Array.isArray(body) ? body : [body];
  const mensagens: MensagemDoPedido[] = [];
  for (const item of itens) {
    if (!item || typeof item !== "object") continue;
    const msg = item as { method?: unknown; params?: unknown; id?: unknown };
    if (typeof msg.method !== "string" || msg.method === "") continue;
    const id = typeof msg.id === "string" || typeof msg.id === "number" ? String(msg.id) : "";
    if (msg.method === "tools/call") {
      const params = msg.params as { name?: unknown } | undefined;
      const nome =
        typeof params?.name === "string" && params.name !== "" ? params.name : "tools/call";
      const recibo = gravados?.get(nome) ?? 0;
      if (recibo > 0) {
        gravados?.set(nome, recibo - 1); // o hook já gravou esta; não se grava de novo
        continue;
      }
      mensagens.push({ nome, id });
    } else {
      mensagens.push({ nome: msg.method, id });
    }
  }
  return mensagens;
}

/**
 * Grava no Analytics Engine os métodos de protocolo de um POST no endpoint MCP
 * (ver acima). Devolve os nomes gravados. Sem binding, não grava nada.
 *
 * `desfechos` é o que a leitura do envelope colheu por `id`; sem ele — corpo
 * não teado, stream cortado — vale o HTTP, que é o critério de reserva de
 * `resolveDesfecho`.
 */
export function recordProtocolMethods(
  analytics: AnalyticsEngineDataset | undefined,
  tag: RequestTag,
  body: unknown,
  status: number,
  desfechos: Map<string, Desfecho> = new Map(),
  gravados?: Map<string, number>,
): string[] {
  if (!analytics || body === undefined) return [];
  const cliente = clientNameFromBody(body);
  const falhouHttp = status >= 400;
  const mensagens = protocolMessagesFromBody(body, gravados);
  for (const { nome, id } of mensagens) {
    const { erro, classe } = resolveDesfecho(id, desfechos, falhouHttp);
    writeToolCall(analytics, nome, erro, tag, classe, "", nome === "initialize" ? cliente : "");
  }
  return mensagens.map((m) => m.nome);
}

/**
 * SESSÃO E CLIENTE (blobs 9 e 10, desde 2026-09-17).
 *
 * O que faltava para o funil de sessão do painel ser um funil de verdade: a
 * telemetria tinha `initialize` e `tools/call` como contagens soltas, sem
 * nada que ligasse duas linhas à mesma sessão — a razão "chamadas por
 * initialize" mistura quantas sessões usaram com quanto cada uma usou, e
 * 2,5 tanto pode ser todo mundo chamando 2 ou 3 vezes quanto 10% chamando 25.
 *
 * O elo é o do próprio protocolo: o servidor devolve `Mcp-Session-Id` na
 * resposta ao `initialize` e o cliente é obrigado a repeti-lo em toda
 * requisição seguinte. O handler continua STATELESS — o transporte do SDK v2
 * não emite id neste modo e, conferido em 16/09/2026 nos sete servidores e
 * no código (`validateSession` retorna sem checar quando não há gerador),
 * também não lê nem valida o que o cliente manda. Então o Worker sorteia o
 * id no `initialize`, devolve no cabeçalho e, nas demais requisições, só lê
 * o que o cliente devolveu e grava. Nada é armazenado; o id é aleatório
 * (UUID v4 do `crypto`) e não identifica pessoa, máquina nem rede — só liga
 * as linhas de um aperto de mão. Colisão de UUID v4 é da ordem de n²/2¹²⁹:
 * não é risco prático.
 *
 * O cliente é o software que se apresentou no `initialize`
 * (`params.clientInfo.name`): claude.ai, Claude Code, Inspector, um scanner
 * com nome próprio. É autodeclarado e descreve o programa, não a pessoa. Vai
 * normalizado (minúsculas, sem versão, vocabulário de caracteres fechado,
 * tamanho limitado) para não virar texto livre na telemetria, e SÓ na linha
 * do `initialize` — as chamadas seguintes chegam ao cliente pela sessão.
 *
 * Id que o cliente manda e não parece um id (fora do vocabulário, comprido
 * demais) é tratado como ausente: continua sem estado, e a telemetria não
 * carrega o que não sabe ler.
 */
export const SESSION_HEADER = "mcp-session-id";
const SESSION_ID_OK = /^[A-Za-z0-9._~-]{1,64}$/;

/** O corpo (mensagem ou lote JSON-RPC) contém um `initialize`? */
export function isInitialize(body: unknown): boolean {
  const itens = Array.isArray(body) ? body : [body];
  return itens.some(
    (m) => !!m && typeof m === "object" && (m as { method?: unknown }).method === "initialize",
  );
}

/**
 * A sessão desta requisição: sorteada no `initialize` (`nova`), lida do
 * cabeçalho nas demais; "" quando não há sessão legível.
 */
export function sessionFromRequest(request: Request, body: unknown): { id: string; nova: boolean } {
  if (isInitialize(body)) return { id: crypto.randomUUID(), nova: true };
  const enviada = request.headers.get(SESSION_HEADER) ?? "";
  return { id: SESSION_ID_OK.test(enviada) ? enviada : "", nova: false };
}

/** Devolve a resposta com o `Mcp-Session-Id` quando a sessão nasceu aqui. */
export function withSessionHeader(response: Response, sessao: { id: string; nova: boolean }): Response {
  if (!sessao.nova || !sessao.id) return response;
  const headers = new Headers(response.headers);
  headers.set(SESSION_HEADER, sessao.id);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Nome do cliente normalizado: minúsculas, caracteres fechados, até 40. */
export function normalizeClientName(x: unknown): string {
  if (typeof x !== "string") return "";
  return x
    .toLowerCase()
    .replace(/[^a-z0-9._+/ -]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

/** `clientInfo.name` do `initialize` (o primeiro, num lote); "" fora dele. */
export function clientNameFromBody(body: unknown): string {
  const itens = Array.isArray(body) ? body : [body];
  for (const m of itens) {
    if (!m || typeof m !== "object") continue;
    const msg = m as { method?: unknown; params?: { clientInfo?: { name?: unknown } } };
    if (msg.method === "initialize") return normalizeClientName(msg.params?.clientInfo?.name);
  }
  return "";
}
