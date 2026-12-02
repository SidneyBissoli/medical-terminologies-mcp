/**
 * Leitura do ENVELOPE da resposta — o que transforma "o servidor devolveu HTTP 200" em "esta mensagem
 * JSON-RPC deu certo / falhou, e por quê" (recusa de esquema sai 200 com `isError`; ferramenta
 * inexistente sai 200 com −32602 — medido em produção em 24/09/2026).
 *
 * Desde 02/12/2026 a leitura mora no `@sbissoli/mcp-telemetry` (mcp-br-commons): os sete servidores
 * copiavam este arquivo, e as cópias já divergiam (232 a 296 linhas). O pacote traz também o PRAZO da
 * leitura (medido no senado em 01/12/2026: o `subscriptions/listen` do protocolo 2026-07-28 deixa o
 * stream aberto, e a leitura em `waitUntil` era cancelada pela Cloudflare, perdendo a linha de
 * telemetria). Aqui fica só o que é DESTE servidor: a regra de classe (src/call-shape.ts, pelo bundle worker-lib (sem tipos: a classe é `string`)), ligada ao pacote,
 * com os nomes de sempre — quem importa daqui e os testes não mudam.
 */

import {
  LeitorDeEnvelope as LeitorDoPacote,
  MAX_DESFECHOS,
  MAX_EVENTO_BYTES,
  PRAZO_LEITURA_ENVELOPE_MS,
  desfechoDaResposta as desfechoDoPacote,
  desfechosDoCorpo as desfechosDoPacote,
  resolveDesfecho,
  teeResposta,
  type ClassificadorDeErro,
  type Desfecho as DesfechoDoPacote,
} from "@sbissoli/mcp-telemetry";
import { classeDoErroRpc, classifyError, errorText } from "../../dist/worker-lib.js";

export { MAX_DESFECHOS, MAX_EVENTO_BYTES, PRAZO_LEITURA_ENVELOPE_MS, resolveDesfecho, teeResposta };

/** A regra de classe deste servidor. */
export const CLASSIFICADOR: ClassificadorDeErro<string> = {
  erroRpc: (codigo, mensagem) => classeDoErroRpc(codigo, mensagem),
  erroDeFerramenta: (result) => classifyError(errorText(result)),
};

/** Desfecho de UMA mensagem JSON-RPC, no vocabulário deste servidor. */
export type Desfecho = DesfechoDoPacote<string>;

export function desfechoDaResposta(msg: unknown): { id: string; desfecho: Desfecho } | null {
  return desfechoDoPacote(msg, CLASSIFICADOR);
}

export class LeitorDeEnvelope extends LeitorDoPacote<string> {
  constructor() {
    super(CLASSIFICADOR);
  }
}

export function desfechosDoCorpo(
  corpo: ReadableStream<Uint8Array>,
  prazoMs = PRAZO_LEITURA_ENVELOPE_MS,
): Promise<Map<string, Desfecho>> {
  return desfechosDoPacote(corpo, CLASSIFICADOR, { prazoMs });
}
