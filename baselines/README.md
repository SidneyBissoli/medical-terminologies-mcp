# Baselines de superfície

Dumps NORMALIZADOS de `tools/list` + resources + prompts, gerados por
`node scripts/dump-surface.mjs` (chaves ordenadas recursivamente, tools por
name / resources por uri / prompts por name, versão do servidor omitida de
propósito — mudaria a cada release e sujaria todo diff). Prática transplantada
do bcb-br-mcp, onde o dump revelou que stdio e worker haviam divergido de
verdade (contrato HTTP sem `minItems`, resources com nomes diferentes,
descrições 12× menores em produção). Nenhum teste unitário pega essa classe.

| Arquivo | Como foi capturado | O que representa |
|:--|:--|:--|
| `surface-stdio-5.1.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-12-04 | 37 tools. Diff para a 5.0.0, deliberado e no CHANGELOG: só descrições — o bloco de proveniência deixa de citar o diagnóstico de origem e `retrieval` passa a ser descrita como não emitida (contrato 2.0 ligado; a chave segue declarada e opcional). |
| `surface-stdio-5.0.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-12-04 | 37 tools. **Mudança que quebra clientes (5.0.0), declarada sem mudar o fio:** o bloco de proveniência de todas as tools deixa de EXIGIR `retrieval` (continua declarada e emitida — tempo 1 do contrato 2.0) e a descrição perde "diagnóstico de origem". O diff para a 3.3.0 junta também as mudanças da linha 4.x (paginação `offset`/`next_offset`, `within` e o resto do CHANGELOG 4.0.0–4.6.0). |
| `surface-stdio-3.1.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-11-24 | 36 tools. Diff para a 3.0.0, deliberado e no CHANGELOG: `match_value_set` nova (aditiva); instruções do handshake citam a ferramenta. |
| `surface-stdio-3.3.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-11-24 | 37 tools. Diff para a 3.1.0, deliberado e no CHANGELOG: `compose_functioning` nova (aditiva, 3.3.0); ranking por sinônimos da fonte em `find_equivalent`/`harmonize_terms`/`match_value_set`/`mesh_search` (descrições e `matched_label`/`matched_via`, 3.2.0); `uri` dos termos de `icd11_lookup`/`icf_lookup` descrito (3.2.1); instruções do handshake citam a ferramenta nova. |
| `surface-stdio-3.0.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-11-24 | 35 tools. **Mudança que quebra clientes (3.0.0):** `validate_codes` e `find_equivalent` aceitam e devolvem `icf` (enum de saída ampliado), e o `find_equivalent` busca a ICF por padrão; `coding` FHIR da ICF (`http://hl7.org/fhir/sid/icf`). `terminology_versions`/`terminology_diff` ficam com 7 terminologias (enum próprio). |
| `surface-stdio-2.6.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-11-23 | 35 tools. Diff para a 2.0.0, deliberado e no CHANGELOG: `icf_search` e `icf_lookup` novas (ICF da OMS, 2.6.0); `validate_codes` e `harmonize_terms` ganham `coding` FHIR (2.5.0); descrições do `outputSchema` (2.4.0); instruções do handshake citam a ICF. |
| `surface-stdio-2.0.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-10-03 | 33 tools. **Mudança que quebra clientes (2.0.0):** saem as 5 `snomed_*` (eram opcionais), `map_snomed_to_icd10` e `map_loinc_to_snomed`; o valor `snomed` sai de `find_equivalent` (`target_terminologies`, `source_terminology`), `validate_codes`, `terminology_versions` e `terminology_diff`; as instruções do handshake passam a dizer que o SNOMED não é servido. |
| `surface-stdio-1.18.2.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-10-03 | 34 tools. Diff para a 1.16.0, deliberado e no CHANGELOG (1.17.0 a 1.18.2): `harmonize_terms` nova (1.18.0, `matched_label` na 1.18.1); descrições de 5 tools reescritas (1.17.2); `loinc_answers` ganha `score` e `loinc_panels.required` vira `boolean | null` (1.18.2). **Capturado atrasado:** as releases 1.18.0 e 1.18.1 subiram sem ele, e o smoke de produção (que deriva a contagem do baseline mais recente) reprovou os dois deploys — o Worker estava no ar, mas o workflow terminou em falha e a auditoria pós-deploy foi pulada. Desde então `src/baseline-sync.test.ts` reprova o PR antes. |
| `surface-http-prod-1.16.0.json` | `--url https://medical.sidneybissoli.com/mcp`, 2026-09-29 (deploy 8dc7a65e) | o que o endpoint hospedado serve desde 29/09/2026 (1.16.0) — byte-idêntico ao stdio 1.16.0 |
| `surface-stdio-1.16.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-09-28 | 33 tools. Diff para a 1.15.0, deliberado e no CHANGELOG: `rxcui` vira `anyOf` [string, integer] em `rxnorm_concept`, `rxnorm_ingredients`, `rxnorm_classes` e `rxnorm_ndc`; `rxnorm_concept.include_related` vira `anyOf` [boolean, "true"/"false"] e perde `default`; descrições; `outputSchema` de `rxnorm_concept` ganha `found` obrigatório e sete campos do conceito viram `string | null` (ausência é resposta, não `isError`). O `http-prod` correspondente é capturado depois do deploy. |
| `surface-stdio-1.12.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-09-16 | 33 tools. Diff para a 1.11.0, deliberado e no CHANGELOG: só `cid10_search` muda — descrição da tool e de `query` (AND entre palavras, vocabulário traduzido) e `vocabulary_notes` opcional no `outputSchema`. O `http-prod` correspondente é capturado depois do deploy. |
| `surface-http-prod-1.12.0.json` | `--url https://medical.sidneybissoli.com/mcp` | o que o endpoint hospedado serve desde 16/09/2026 (1.12.0) — byte-idêntico ao stdio 1.12.0 |
| `surface-stdio-1.11.0.json` | `--stdio` sobre `dist/index.js` do fonte, 2026-09-13 | 33 tools. Diff para a 1.10.0, todo deliberado e no CHANGELOG: `additionalProperties: false` em todas as tools (esquemas estritos de 11/09) e `icd11_hierarchy` com `uri` e `language`, `code` opcional e descrição nova (bloco/intervalo). O baseline `http-prod` correspondente é capturado depois do deploy. |
| `surface-stdio-1.10.0.json` | `--stdio` sobre `dist/index.js` do fonte atual | o que o canal npm publica (SNOMED off = 33 tools, o default: 31 de terminologia + `search`/`fetch`) |
| `surface-http-prod-1.10.0.json` | `--url https://medical.sidneybissoli.com/mcp` | o que o endpoint hospedado serve DE FATO |
| `surface-{stdio,http-prod}-1.9.1.json` | idem, 2026-09-01 | a captura inicial (31 tools); o diff para a 1.10.0 são só as duas tools do contrato Deep Research |

## Medição da captura inicial (2026-09-01)

**As duas superfícies são IDÊNTICAS byte a byte** — 31 tools, 4 resources,
3 prompts, mesmo `serverName`. Não é sorte: o worker reutiliza o `registerAll`
do build do pacote pai (`worker/src/server.ts` importa `dist/worker-lib.js`),
então stdio e worker partilham a superfície por construção, e a produção
estava recém-deployada (1.9.1, 31/08). As divergências possíveis aqui são de
DEPLOY (fonte à frente da produção), não de definição dupla como era no bcb
pré-fundação — por isso o script não tem modo `--source`.

Até a 1.18.x havia o flag `ENABLE_SNOMED_TOOLS` (com ele, mais 6 tools), e o
baseline era capturado no DEFAULT de propósito. Desde a 2.0.0, com o SNOMED
aposentado, há uma superfície só.

## Como usar no gate

Depois de qualquer mudança que possa mexer na superfície:

```bash
npm run build
node scripts/dump-surface.mjs --stdio > depois.json
# diff contra o baseline vigente (surface-stdio-1.10.0.json)
```

Toda diferença precisa ser deliberada e listada no CHANGELOG. Depois de um
deploy do worker, recapturar `--url` e conferir que voltou a bater com o stdio
(a propagação da Cloudflare serve isolates mistos por alguns segundos — se
divergir logo após o deploy, re-sondar antes de concluir deriva).
