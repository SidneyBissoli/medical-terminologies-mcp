# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [5.2.2] - 2026-12-30

### Changed

- **README and LEIA-ME no longer offer installation or listing through Smithery.** Smithery became a static public directory (read at smithery.ai/future on 2026-12-30): its CLI, API, accounts and submission page were shut down. The `npx smithery mcp add` command and the "Listing on Smithery" section are gone; the listing itself stays online and the badge still links to it. No code changed.

## [5.2.1] - 2026-12-30

### Changed

- **`terminology_versions` declares MeSH 2027.** The NLM MeSH Linked Data API, the one this server queries, now serves the 2027 edition (read on 2026-12-30: the API reports year 2027, descriptor D005234 answers as "Steatotic Liver Disease" instead of "Fatty Liver", and 115 descriptors carry a 2027 introduction date). The MeSH entry moves from `2026` / `2025-11` to `2027` / `2026-12` (the date of the 2027 descriptor file), and its cadence text reads "annual (November–December)". The `mesh_*` tools needed no change: they always return what the API serves.

## [5.2.0] - 2026-12-17

### Added

- **`annotations.title` nas 37 tools**, igual ao `title` de cada uma (`search`/`fetch` inclusive). O Claude Connectors Directory lê o título de exibição ali (política do diretório, item 5E). Vem da peça comum (`@sbissoli/mcp-surface/anotacoes`, 0.8.0), chamada no início de `registerAll` para cobrir o stdio e o Worker; `src/anotacoes.test.ts` prova pelo `tools/list` com forma de cliente, e `register.test.ts` passa a esperar o título nas anotações do fio. `@sbissoli/mcp-surface` passa de `devDependencies` a `dependencies`, porque o bundle do stdio deixa os pacotes de fora (`--packages=external`).

### Changed

- **`PRIVACY.md` completa**: passa a dizer o que a telemetria por chamada grava (tool, desfecho e classe do erro, nomes dos parâmetros, país e organização da rede, idas às fontes), sem IP nem conteúdo de consulta. O que se grava não mudou.
- **Sentinela dos `overrides` do npm**, pela peça comum (`@sbissoli/mcp-tool-tests` 0.6.0, `suiteDosOverrides`): o teste `overrides-sentinela.test.ts` reprova, dizendo qual remover, quando o terceiro consertou e um override ficou redundante, ou ninguém mais puxa a dependência. Todo remendo de terceiro passa a ter quem avise que pode sair (pedido do dono, 05/12/2026).

## [5.1.0] - 2026-12-04

### Changed

- **Provenance contract 2.0 is on: the retrieval measurement leaves the answer and stays only in the
  telemetry.** The server now emits `contract_version: "2.0"`. No provenance block carries `retrieval` any
  more — not in `structuredContent`, not in the `_meta` mirror, and the text footer no longer has the
  "Unstable retrieval" line. The answer keeps the provenance itself (source, URL, data vintage, extraction
  instant, citation, license, and `revision`/`notices`/`derived` as before). The server still measures every
  trip to the origin, and the same measurement keeps reaching the hosted Worker's telemetry
  (`blob11`/`double4`/`double5`, since 5.0.0).
- **Minor, not major:** the removed key has been declared optional in every tool's `outputSchema` since 5.0.0
  (step 1 of the rollout). The schemas keep declaring it, with a description saying it is no longer emitted;
  the provenance-block descriptions no longer mention origin diagnostics. Baseline
  `baselines/surface-stdio-5.1.0.json` (the diff to 5.0.0 is only those descriptions).

## [5.0.0] - 2026-12-04

### Changed

- **Provenance libraries of contract 2.0, step 1: the wire does not change.** `@sbissoli/mcp-provenance` 0.5.0
  and `@sbissoli/mcp-upstream` 0.5.3. Contract 2.0 moves the retrieval diagnostics (`retrieval`: trips,
  attempts, anomalies overcome) out of the answer: how hard the origin was to reach is for whoever maintains the
  server, not for the reader — a value that arrives after a retry is the same value. This release is step 1 of
  the two-step rollout: the server keeps emitting contract 1.3, so every block still carries `retrieval` exactly
  as before (byte-identical `structuredContent`, `_meta` and footer). What changes is the advertised
  `outputSchema` of all 37 tools: the provenance block still declares `retrieval` but no longer requires it,
  and its description no longer mentions the origin diagnostics. Step 2 (`contractVersion: "2.0"`, `retrieval`
  off the wire) comes after a fixed period with this release live, so a connector that cached the old schema
  never receives a block without the key it requires.
- **Major, not minor:** a field that was guaranteed in every tool's output became optional, and the surface
  lock (`@sbissoli/mcp-surface`) classifies that as a contract break — even though no response changes in
  this release. Baseline `baselines/surface-stdio-5.0.0.json`.

### Internal

- **The hosted Worker's telemetry records the retrieval measurement.** The tool-call row in Analytics Engine
  gains `blob11` = anomalies overcome (`"http_5xx:2,timeout:1"`, `""` when none), `double4` = trips to the origin
  and `double5` = attempts (retries included), through `colunasDeObtencao` of `@sbissoli/mcp-telemetry` 0.2.0;
  `double2`/`double3` are written as 0. The measurement is the whole call's (every origin, the WHO OAuth token
  included), captured by the dispatcher while the call's collectors are still open. A call that did not reach
  the origin (cache, bundled dataset) and protocol rows write `""`, 0, 0.

## [4.6.0] - 2026-12-04

### Changed

- **The published text no longer tells the server's history.** The initialize instructions said "SNOMED CT is
  NOT served (retired in 2.0.0)"; they now say "SNOMED CT is NOT served". The `info://licenses` notice said the
  ICD-10 → ICD-11 mapping was "shipped in v1.4.0" and that SNOMED CT "was retired in 2.0.0"; it now says what
  holds (SNOMED CT is not served: no public Snowstorm host exists and the content needs a per-country license).
  The five LOINC axis fields of `loinc_details`/`loinc_search` lose "read 2026-11-28" and `mesh_search`/
  `mesh_descriptor` lose "measured 2026-11-28" (the count of 13 Portuguese labels stays).
- **`info://server`: `retired: ['SNOMED CT (2.0.0)']` becomes `not_served: ['SNOMED CT']`.** A reader of that
  resource keyed on `retired` must read `not_served`.

Published surface changed, so minor; no tool behaviour changed.

### Internal

- **Coverage guard and tool-selection catalog now come from the portfolio packages**
  (`@sbissoli/mcp-tool-tests` 0.3.0, `@sbissoli/mcp-evals` 0.4.0). `src/test-coverage.test.ts` was a hand copy
  of the checks and lacked one: a case recorded both as `.json` and `.json.gz`; it now has it.
  `src/evals/catalog.ts` reads `toolRegistry` through `catalogFromToolList` instead of capturing `registerAll`
  and re-attaching the schemas by hand (the 37 tools come out identical: description, schema and area), and
  the package enforces the cluster partition. Tests only; the surface is unchanged.

## [4.5.0] - 2026-12-02

### Fixed

- **A search the WHO cut read as complete.** The WHO search returns at most 50 entities for an ICD-11 query and
  marks the cut with `resultChopped` ("If the search matches too many results, then the result is chopped",
  swagger v2); every recorded 50-entity answer carries `true`, every shorter one `false`, and in production
  "fracture", "infection" and "pain" all stop at exactly 50. The server ignored the flag, so `icd11_search` said
  "Found 50 results" and, since 4.4.0, `next_offset: null` on the last page, as if nothing else matched.
  `icd11_search` and `icf_search` now answer `result_chopped`, say "50+ results" and that more match than these,
  and point to narrowing the query or `within`. The API has no offset, so what the WHO cut stays out of reach.
  `total_count` is described as a floor when `result_chopped` is true. No ceiling is stated for the ICF: no ICF
  search was seen cut (the largest seen was 45, for "a").

## [4.4.0] - 2026-12-02

### Added

- **Five searches page through their results: `icd11_search`, `icf_search`, `rxnorm_search`, `cid10_search` and
  `loinc_search` take `offset` and answer `offset` and `next_offset`** (the `offset` of the next page with the same
  arguments; `null` at the end). Until now they returned at most `max_results` (up to 100) and said `total_count`
  was larger, with no way to reach the rest. ICD-11, ICF and RxNorm slice the ranked list the source already hands
  over whole; CID-10 slices the bundled dataset; LOINC asks Clinical Tables for the page with its own `count`/`offset`
  (the first page keeps the request every caller has always made). The text says the next page too, item numbers
  continue across pages, and an `offset` past the end says how many matched instead of "no results". Clinical
  Tables serves only the first 7,500 results of a search, so `loinc_search` takes `offset` up to 7,400 and says so
  when a search matches more.
- **`mesh_search` says why it has no pages**: the NLM lookup has no offset (an `offset` sent is ignored and the
  same first page comes back, measured 2026-12-02). The description now says to narrow the query or use `match`
  when `total_count` equals `max_results`.

### Fixed

- **`mesh_search` with `max_results` above 50 always failed.** The NLM lookup refuses `limit` above 50 with
  HTTP 400; the schema accepts up to 100. Above 50 the search now asks for 50 and the answer says the source
  returns at most 50 (no next page), instead of failing. The schema keeps 1-100, so no call that worked changes.
- **The approximate fallback of `rxnorm_search` listed the same concept once per atom.** RxNav's `approximateTerm`
  returns one candidate per atom ("metfromin 500": RxCUI 6762 eight times in a row), and every copy was a result.
  Each RxCUI now appears once, at its best rank, and every page asks RxNav for the same pool (100 candidates;
  `maxEntries` is not a count there: 5 gave 8 candidates), so the pages of one query agree.

### Internal

- **Static guard: a tool that cuts at `max_results` must have `offset` or a measured reason not to**
  (`limiteSemPaginador` from `@sbissoli/mcp-tool-tests`, in `src/test-coverage.test.ts`; the only exception is
  `mesh_search`, and an exception that is no longer needed fails too).

- **The answer eval (layer 4b) runs through `@sbissoli/mcp-evals/answers` 0.3.0**, extracted from here and from the
  senado; `src/evals/run-answers.ts` keeps only this server's configuration. A partial run (`--only`) now appends to
  the day's report instead of overwriting it (the senado's fix of 2026-12-01).

- **Recording and replay of the per-tool test layer come from `@sbissoli/mcp-tool-tests` 0.2.0** (mcp-br-commons),
  swapping `globalThis.fetch` instead of `nock`. The 37 recordings were converted offline from the `nock` format,
  byte for byte (no source was called again), and replay identically; 8 above 64 KB are now `.json.gz`. The replay
  gained the response-size gate (~80k characters). The recorder keeps dropping the WHO token exchange and now
  refuses a recording that still mentions it. Tests only; nothing changes in the server.

### Changed

- **A leitura do envelope para a telemetria passa a vir do `@sbissoli/mcp-telemetry` 0.1.0**
  (mcp-br-commons): os sete servidores copiavam o mesmo `worker/src/envelope.ts`, e as cópias
  divergiam. Ganha o PRAZO da leitura medido no senado em 01/12/2026: o `subscriptions/listen` do
  protocolo 2026-07-28 deixa o stream aberto, e a leitura em `waitUntil` era cancelada pela
  Cloudflare, perdendo a linha de telemetria. `worker/src/envelope.ts` vira adaptador (a regra de
  classe daqui, via `worker-lib`, ligada ao pacote, mesmos nomes); os testes do envelope passam sem
  alteração. Só o Worker muda.

## [4.3.3] - 2026-11-29

### Fixed

- **A transient MeSH failure was cached for 24 hours as an empty label.** The MeSH client fetches each tree number, term and qualifier of a descriptor in parallel; a failed fetch came back as an empty string and that empty string was stored with the 24-hour TTL. `mesh_tree` then served one of the two trees of Diabetes Mellitus (D003920) as `tree_number: ""`, with the number still visible in its URI, and the same applied to term and qualifier labels. A failed fetch is no longer cached (the next call asks the source again), and a tree number whose fetch fails is read from its URI (`http://id.nlm.nih.gov/mesh/C18.452.394.750` → `C18.452.394.750`). Found by the new per-tool case table while calibrating it against the live sources; contract tests pin both the fallback and the no-caching.

## [4.3.2] - 2026-11-29

### Fixed

- **`rxnorm_ingredients` listed the combinations that contain a drug as its ingredients.** For metformin (6809) it returned metformin plus 17 multi-ingredient concepts ("glipizide / metformin", "metformin / sitagliptin", …). This defect predates 4.3 and comes from the same RxNorm behavior behind 4.3.1: an ingredient, a salt or a single-drug component is related to every combination containing it. A multi-ingredient concept is now listed only when the concept itself has more than one ingredient (Janumet keeps sitagliptin, metformin and metformin / sitagliptin). Found in the full 37-tool sweep after 4.3.1; live fixtures and a daily integration check added.

## [4.3.1] - 2026-11-29

### Fixed

- **4.3.0 gave "metformin 500 mg" the combination class (A10BD) in `harmonize_terms` and `atc_classify`.** The best candidate is a single-drug component (860974, "metformin hydrochloride 500 MG"), and RxNorm relates a component to every combination that contains it (1 ingredient, 13 combinations). 4.3.0 read those combinations as if the component were one. A concept is now read as a combination only when it has more than one ingredient; otherwise its ingredient's class is used (A10BA). Found by the post-deploy check through the connector; live fixture and a daily integration check added.

## [4.3.0] - 2026-11-28

The 37-tool sweep that led to 4.2.0 also noted four smaller findings; they were left out of 4.2.0 and are fixed here, with two more defects found while measuring them. Each was confirmed against the source before the fix.

### Fixed

- **`harmonize_terms` returned no ATC class for a drug written with its strength.** The ATC classes came from RxClass `byDrugName` with the term as typed, and RxClass resolves only bare names: "metformin 500 mg" got nothing, "metformin hydrochloride" only the combination class (A10BD), and "metformin" its own class mixed with 13 combinations. The classes now come from the active ingredient of the candidate the row shows first (`RxNormClient.getATCForConcept`): the ingredient itself, the base of a salt, or, for a combination product, the combination. "metformin 500 mg" → A10BA. A candidate that does not resolve passes to the next one; a drug row without candidates gets an empty list.
- **RxNorm candidates included retired concepts.** RxNav `approximateTerm` ranked RxCUI 316256 (obsolete since 2009) first for "metformin 500 mg", so `harmonize_terms` and the approximate fallback of `rxnorm_search` could suggest a code nobody should store. The query now asks for active concepts only (`option=1`).
- **`rxnorm_classes` attributed the classes of combination partners to the drug.** For metformin it listed "A10BB Sulfonylureas" (from glipizide/metformin) and "A10BD Combinations…". RxClass relates an ingredient to every product that contains it; rows from a multi-ingredient concept are now dropped unless the concept asked about is itself a combination (Janumet keeps A10BA, A10BH and A10BD). Metformin: 21 → 18 classes, the three removed being those.
- **`atc_classify` found nothing for "metformin 500 mg" and only combinations for "metformin hydrochloride"**, for the same RxClass reason. When no row of the name lookup belongs to a single-ingredient drug, the tool now adds the classes of the best active RxNorm match's ingredient first, and the text says so; every row still names the drug it belongs to.
- **`compose_functioning` suggested postcoordinated clusters as conditions, each with a null FHIR `coding`.** "climbing stairs" got five (`PG50&XE3HC`, …): a cluster is no single WHO entity. The conditions role now keeps stem codes only, as `harmonize_terms` already did; clusters are built with `icd11_postcoordination`.
- **`mesh_descriptor` served a Spanish heading for an English request.** The MeSH Linked Data API ignores `Accept-Language` and sends every language a record has, in no fixed order; the client took the first. D002493 lists Spanish first ("Enfermedades del Sistema Nervioso Central"). The heading is now picked by language: the one asked for when the record carries it, otherwise English. New output field `label_language` says which.
- **The MeSH `language` parameter promised translations NLM does not publish.** NLM publishes MeSH in English; a SPARQL count over the whole dataset found 13 Portuguese labels (2026-11-28). The descriptions of `mesh_search`, `mesh_descriptor`, their `language` parameter, the server instructions and `find_equivalent` now say so, `mesh_descriptor` notes in its text when the language asked is not published, and nothing is machine-translated.
- **`loinc_search` and `loinc_details` presented five LOINC axes the source does not serve.** The NLM Clinical Tables API documents COMPONENT, PROPERTY and METHOD_TYP but no TIME_ASPCT, SYSTEM, SCALE_TYP, CLASS or STATUS; asked for anyway, it answers null. The server sent them out as empty strings, as if the source had left them blank, and `loinc_details` printed "Active" as the status of every term. The five fields stay in the output schema, always empty, and their descriptions now say the source does not serve them; the text points to the term's page on loinc.org instead of printing "N/A" or "Active". The client no longer requests fields the API does not document. A daily integration check flags the day the source starts serving one of them.

A sweep that called all 37 tools once through the hosted connector (2026-11-28) found five defects; each was confirmed against the source before the fix.

### Fixed

- **`rxnorm_ndc` listed no NDCs for any drug.** The client read the `ndcGroup` shape of a different RxNav endpoint, while `allndcs.json` answers `ndcConcept.ndcTime[].ndc[]`; the only fixture was the empty answer for an ingredient, so the parser was never seen working. RxCUI 861007 (metformin 500 MG Oral Tablet) now lists its 515 active NDCs. New live fixture and a daily integration check.
- **`rxnorm_classes` repeated each class hundreds of times and exposed a SNOMED CT class.** RxClass `byRxcui` answers one row per related product and class (429 rows, 20 distinct, for metformin). The list now has one entry per class and relationship; rows whose source vocabulary is SNOMED CT are dropped, because the RxNav terms put SNOMED CT content in RxClass under the SNOMED CT Affiliate licence, which this server does not hold. ATC rows, which carry no relationship name, now report their vocabulary (`ATC`, `ATCPROD`) in `source` instead of an empty string.
- **`icd11_postcoordination` returned no axes for every code.** It asked a `/codeinfo/{code}/postcoordination` endpoint that the ICD-API does not have. The axes are now read from the MMS entity's `postcoordinationScale` (ICD-API swagger v2). The two flags are strings in the WHO schema: `requiredPostcoordination` "false" was read as required, and `allowMultipleValues` (`AllowAlways`, `NotAllowed`, `AllowedExceptFromSameBlock`) was never "true"; both are now read as the schema defines them.
- **`validate_codes` and `map_icd10_to_icd11` called E11.9 a non-existent ICD-10 code.** WHO ICD-10 defines some fourth characters once for a whole block (E10-E14: .0 coma … .9 without complications), so the WHO transition tables list only the category. Such a subcategory now resolves through its category when it also exists in the bundled CID-10 V2008: `map_icd10_to_icd11` returns the category's mapping (E11.9 → E11 → 5A11, `icd10.code` shows E11, and the text says so), and `validate_codes` marks it valid with the CID-10 title and both sources named. A code neither source lists (I10.5) stays not found. The `found` and `icd10` descriptions of the output schema say this.
- **`find_equivalent` cut MeSH and RxNorm candidates before ranking them.** For "asthma" with `limit: 1`, MeSH returned "Anti-Asthmatic Agents" (score 0) instead of "Asthma" (score 1), because the cut followed the source's order. MeSH and RxNorm now bring a pool of 25, as LOINC already did, and the per-terminology limit applies after ranking.
- **The hosted server served no icon.** The landing page declared `/icon.png`, but no route served it (404 on the custom domain, and on `/favicon.ico`), so directories that read the server favicon showed none. Both paths now serve a 256x256 PNG of the project icon.

## [4.1.0] - 2026-11-26

### Changed

- **Every output property of `match_value_set` and `compose_functioning` is now documented.** The four `counts` fields of `match_value_set` (`exact`, `strong`, `needs_review`, `no_candidates`) and the four top-level fields of `compose_functioning` (`term`, `functioning`, `measures`, `conditions`) had no `description` in the advertised `outputSchema`. The mcpscore rule `tools_output_properties_documented` flagged exactly these eight in production (207/208 since 4.0.0). Only descriptions changed: types, names and values are the same, so a client needs no change. A new gate in `src/register.test.ts` walks the advertised schemas the way the auditor does and fails on any undocumented property.

## [4.0.0] - 2026-11-24

First npm / MCP Registry release since 2.4.0. It carries **4.0.0** (`terminology_versions` lists ICF, breaking) on top of **3.4.0** (`within`: search bounded to branches of the hierarchy, additive) on top of **3.3.0** (`compose_functioning`, a new tool, additive) on top of **3.2.1** (fix: `icd11_lookup`/`icf_lookup` rejected by strict clients) on top of **3.2.0** (rankings use the synonyms the sources publish) on top of **3.1.0** (`match_value_set`, a new tool, additive), on top of **3.0.0** (ICF in the cross-terminology tools), on top of 2.6.0 (ICF, two new tools) and 2.5.0 (FHIR `Coding`, new output field). Those intermediate versions ran only on the hosted endpoint and were never published to npm or the MCP Registry; upgrading from 2.4.0 brings all of them.

### Breaking

- **`terminology_versions` and `terminology_diff` now cover ICF (4.0.0, Phase 24.3c)**: `terminologies[].code` (`terminology_versions`) and `terminology` (`terminology_diff`) can carry the value `"icf"`, and the full table has 8 entries instead of 7. A client that switches over a closed list of seven values must handle the eighth. The ICF record: WHO, the same pinned release as ICD-11 (`2026-01`, moved by the same `WHO_ICD11_RELEASE_ID`), annual cadence, queried live (not bundled), source `https://icd.who.int/browse/2026-01/icf/en`, no changelog URL. `terminology_diff` on ICF is guidance only, like every live terminology. The Deep Research index gains the `version:icf` record.
- **`validate_codes` and `find_equivalent` responses can now carry the value `"icf"`** in `results[].terminology` (`validate_codes`) and in `searched_terminologies`, `groups[].terminologies` and `groups[].members[].terminology` (`find_equivalent`). A client that switches exhaustively over the old values must handle `icf`. `find_equivalent` also searches ICF **by default**: callers who want the old four-terminology fan-out pass `target_terminologies: ["icd11", "loinc", "rxnorm", "mesh"]`. Nothing else changed shape; `terminology_versions` and `terminology_diff` keep their seven terminologies on purpose (their enum is now their own, so they never accept a value they cannot answer for).

### Fixed

- **`icd11_lookup` and `icf_lookup` broke their own output schema whenever the entity had inclusions, exclusions or index terms (3.2.1)** — almost every entity. The server read an `@id` on those terms, but the WHO `Term` object has none (ICD-API swagger v2: a label plus `foundationReference`/`linearizationReference` when the term comes from another entity). So every `uri` was missing from the wire, and a client that validates `structuredContent` (claude.ai does) rejected the whole response. Each term's `uri` is now the entity it comes from: the referenced entity when the WHO names one, otherwise the entity being looked up. The type is unchanged. The output-contract gate now mocks terms in the WHO's real shape; before, its mock had no terms at all.

### Changed

- **Rankings use the synonyms the sources publish (3.2.0, Phase 24.5a).** Measured first (15 term → code pairs with a known answer, `scripts/measure-synonyms.mts`): ranking by title alone put the right code first in 1 of 15 pairs, and it demoted the WHO's own best answer (ICD-11 BA41 from 1st to 6th for "heart attack").
  - `find_equivalent` scores each candidate by the best of its title and the synonyms its source publishes: WHO matched synonyms for ICD-11 and ICF, LOINC related, consumer and short names, and the MeSH entry term that found it. The winning synonym is reported in the new `matched_label`. LOINC now fetches 50 candidates and applies `limit` after ranking: "body weight" → 29463-7 used to sit 46th in the source order. Retired LOINC codes ("Deprecated…") are dropped, as `harmonize_terms` already did.
  - `harmonize_terms` (labs) scores LOINC related names too (e.g. "HbA1c" → 4548-4, exact), and its LOINC page goes from 25 to 50.
  - `match_value_set` scores each member against the synonyms its source publishes (ICD-11/ICF inclusions and index terms, LOINC related names, MeSH entry terms). The new `matched_label` says which one matched.
  - The lexical score applies light, symmetric English stemming ("dressed" ~ "Dressing"). `exact` still needs the same words.

### Added

- **`within` on `icd11_search`, `icf_search` and `cid10_search` (3.4.0): search inside branches of the hierarchy.** For a form field that accepts only one chapter or group. ICD-11 takes a chapter number ("06", "V"), a block range, a category code or an entity URI; ICF takes a category code or URI. Both hand the WHO its own `subtreesFilter` (ICD-API swagger v2), and a live integration test checks that the results stay inside the branch. CID-10 takes a chapter number, a range of categories or a code, and filters the bundled dataset. A branch that does not exist is an error naming it, never a silently unbounded search. Each response echoes the resolved branches in the new `within` field (empty when unbounded). Requested by a clinical terminology practitioner (Phase 24.4b), as the alternative design to `match_value_set`.
- **`compose_functioning` (3.3.0, 37 tools): one functional concept, coded in its roles.** For a term like "walking speed" it returns the ICF activity (`functioning`), the LOINC observation that measures it (`measures`), and the ICD-11 condition (`conditions`, chapter V and extension codes excluded). Each ICF category carries `icd11_counterpart`, the ICD-11 entity the WHO itself ties to it. Measured in production on 2026-11-24: ICD-11 chapter V ("Generic functioning domains") holds the same WHO entities as the ICF generic level (d450 Walking IS VW13 Walking, entity 1550548595; d470 is VW16), and lists finer ICF categories as index terms (d4500 → VW13). So that link is read from the WHO (`link: same_entity | index_term`), never guessed. The other roles are lexical suggestions with the `find_equivalent` score (`match_score`/`match_type`/`matched_label`), to be reviewed by a person. Every candidate carries its FHIR `coding`. Requested by a clinical terminology practitioner (Phase 24.6).
- **`mesh_search` falls back to MeSH entry terms (3.2.0).** When no descriptor label matches a lay word ("heart attack", "bedsore"), the search goes through MeSH entry terms. It finds them with the NLM term lookup, then maps each one to its descriptor with one SPARQL query (3-8 s, measured), so the fallback only runs when the label search came back empty. It reports the route in the new `matched_via` (`descriptor_label` | `entry_term`) and, per descriptor, `matched_term`. `find_equivalent` uses the same fallback.
- **`match_value_set` (3.1.0, 36 tools): "which code of THIS value set fits this field?"** You send free-text `terms` (up to 50) and the `value_set` as `{ code, terminology }` pairs (up to 100, any of the eight terminologies, mixed if needed); only members of that set can be suggested. Every member is first confirmed at its source with the `validate_codes` logic (official title and FHIR `coding`); members that do not exist or cannot be checked are listed in `value_set.unconfirmed` and never ranked. Terms are then ranked against the confirmed members with the `harmonize_terms` score and labels (exact / strong / needs_review); members sharing no word with a term are left out. Lexical only (meaning-based matching is Phase 24.5). The caller brings the set, so no licensed value-set content (VSAC/UMLS) is hosted. Requested by a clinical terminology practitioner (Phase 24.4).
- **ICF in `validate_codes` and `find_equivalent` (3.0.0).** `validate_codes` accepts `terminology: "icf"` (e.g. `d450`), confirms the code at the WHO and returns its FHIR `Coding` with system `http://hl7.org/fhir/sid/icf` (HL7 THO NamingSystem "ICF", read 2026-11-23), the lower-case category code and the pinned release as `version`; its provenance block is `WHO ICD-API (ICF)`. `find_equivalent` searches ICF by default and accepts `icf` in `target_terminologies` / `source_terminology`; ICF comes last in the tie-break order so the ranking of the four older terminologies is unchanged, and uncoded ICF blocks are left out (a candidate is a code). The default fan-out therefore makes one more WHO request, in parallel (Phase 24.3b).

- **ICF: `icf_search` and `icf_lookup` (35 tools).** The WHO International Classification of Functioning, Disability and Health — body functions (b), body structures (s), activities and participation (d), environmental factors (e) — for rehabilitation and home-care coding, which ICD-11 (diagnoses) does not cover. Served by the same WHO ICD-API, OAuth credential and pinned release (2026-01) as ICD-11; measured before any code (CI integration run of 2026-11-23: "walking" → d450, "andar" in Portuguese → d450 Andar, release list 2024-01/2025-01/2026-01). Official translations via `language` (e.g. `pt`), never machine-translated. Each result carries the ICF `component`. Its own provenance preset (`WHO ICD-API (ICF)`) and cache prefix, so an answer never mixes ICD-11 and ICF diagnostics. License read at WHO's licensing of WHO Classifications: CC BY-ND 3.0 IGO (NOTICE.md, README, LEIA-ME, `info://licenses`). The server instructions now route functioning and disability questions to ICF. Requested by a clinical terminology practitioner (Phase 24.3).

- **FHIR `Coding` on confirmed codes (`validate_codes`, `harmonize_terms`).** Each `validate_codes` result now carries `coding` (`system`, `code`, `display`, and `version` when the call knows the release it read), ready to store in a FHIR resource. It is `null` when the code was not confirmed, so an unconfirmed code never reaches a FHIR resource. Each `harmonize_terms` candidate carries the same `coding` for the code as the source returned it; it is still a candidate, and `needs_review` rows need a person before storing. System URIs were read at their publishers: FHIR R4 (LOINC, RxNorm, ATC, ICD-10), WHO ICD-API and the HL7 terminology guide (ICD-11 MMS: the code is the entity id, the short code travels in the WHO `classificationCode` extension), HL7 THO 7.5.0 (MeSH) and the RNDS `BRCID10` NamingSystem (Brazilian CID-10, status draft; codes keep the DataSUS undotted form). FHIR JSON forbids `null`, so `version` and `extension` are omitted when unknown. Requested by a clinical terminology practitioner (Phase 24.1).

### Fixed

- `validate_codes` and `harmonize_terms`: the Markdown table cells now escape `\` before `|`. A source text containing a backslash right before a pipe used to undo the pipe escape and break the table row (found by code scanning, `js/incomplete-sanitization`). The structured content is unchanged.

### Security

- Workflows `ci`, `integration`, `mcpscore` and `publish` declare a top-level `permissions: contents: read` (code scanning, `actions/missing-workflow-permissions`).

## [2.4.0] - 2026-10-27

Renumbered from 2.3.1 (never published) to 2.4.0: the published surface changed (`outputSchema` descriptions), which by this repository's convention is a minor bump.

### Fixed

- **Every top-level property of every tool's `outputSchema` now carries a
  `description`.** mcpscore 1.29 added `tools_output_properties_documented`
  (LOW): 143 output properties across 31 of the 33 tools had none (query echoes, counts,
  result lists, the `find_equivalent` per-terminology results and the
  `ranking`/`counts` objects of `find_equivalent` and `harmonize_terms`), so
  production fell to 206/207 and the post-deploy gate (floor 100) went red.
  Descriptions only, written from the handler that fills each field; no
  field, type or value changes. stdio now passes the rule (174/176, no failing
  rule). Surface lock, `server.json` and `lhm.plugin.json` regenerated.

### Changed

- **Production smoke: a tool that failed with the source up is called once
  more before being judged** (`@sbissoli/mcp-live-source` ^0.4.0, dev; only
  the lockfile and this note change here). The owner's decision on
  2026-10-22 after a measurement on bcb: the minimal probe answered from
  cache while heavy requests timed out, and checks came out red "with the
  source up" in one run and green in the next. `verificar` now repeats the
  call once: answered on the 2nd = a hiccup of the source (warning `Fonte
  indisponível`, line `[AVISO] … passou na 2ª chamada`); failed again =
  red. Source down on the probe, expected errors and throwing assertions do
  not repeat.
- **Production smoke: the WHO probe goes with a token, like the server.** The
  ICD-11 API has no resource that answers without a bearer token, so the
  `who-api` probe could only "expect the 401" and read it as "the origin is
  up" — blind to a broken auth on the WHO side, which would paint the deploy
  red. Now, with `WHO_CLIENT_ID`/`WHO_CLIENT_SECRET` in the environment (the
  deploy job passes the repository secrets to the smoke step), the script
  obtains a token exactly as `who-client.ts` does (client credentials, scope
  `icdapi_access`, 15 s) and GETs `/icd/entity` with it: 2xx JSON = serving;
  401/403 = the WHO refusing the credential the server uses = not serving us,
  a warning (`recusaEhFora`, `@sbissoli/mcp-live-source` 0.3.1). If the token
  request fails, the probe goes without a token and the 401 reads the same
  way. Without credentials (a local run) the previous behaviour stays.
- **Production smoke: a source that is down is no longer a failed deploy.**
  `scripts/smoke-mcp.mjs` now runs every check through `criarSmoke` from
  `@sbissoli/mcp-live-source` 0.3.0 (dev). Measured on 2026-10-22 in the
  sibling servers (bcb, ibge): the smoke only sees `isError` plus a text on
  the wire — the class of the upstream error does not travel — so a tool
  degrading because the NLM or the WHO was unreachable went red as "returned
  error" with the Worker live at the right version, and the portfolio panel
  opened "Deploy FAILED". This script decided the same way (`fail(...)` per
  block). Now a tool answering `isError` unexpectedly triggers a direct probe
  of the source(s) that check names — `rxnav` (RxNorm/ATC,
  `/REST/version.json`), `clinicaltables` (LOINC, `loinc_items` search),
  `mesh` (MeSH RDF, descriptor D003920), `who-token` (the ICD-11 OAuth
  issuer's `openid-configuration`) and `who-api` (`/icd/entity` WITHOUT a
  token: the expected 401 is the origin standing up and refusing) —: source
  down = `::warning title=Fonte indisponível::<check>`, exit 0; source
  serving = red with the tool's text. A check that throws (assertion, HTTP,
  JSON-RPC) is a deploy defect and never probes; pedagogical refusals are
  `esperaErro`; `cid10_search` and `map_icd10_to_icd11` read bundled data and
  declare no probe; `fetch` picks its probe from the id prefix.
  `find_equivalent` answering with fewer provenance blocks than sources (a
  source that errors gets no block) is handed to the package as an error, so
  the probes decide. New `node scripts/smoke-mcp.mjs --sonda` asks only
  whether the sources are serving (exit 0/2; `SMOKE_SONDA_<NAME>` points a
  probe elsewhere). Coverage unchanged: same checks, arguments and
  assertions (14 over HTTP, 11 over STDIO). Proved 2026-10-22: `--sonda`
  exit 0 with the five probes serving and 2 with one pointed at a closed
  port; production "14 de 14 verificadas", STDIO "11 de 11"; `npm test`
  green.
- **Daily live contract: a source that is down skips the case, drift fails
  it.** `src/integration/live-apis.integration.test.ts` runs every case that
  reaches the network in `aoVivo` from `@sbissoli/mcp-live-source/vitest`
  (0.2.0, dev): after the clients' own retries, a source that is down
  (timeout, network, 429, 5xx) SKIPS the case and is annotated
  `::warning title=Fonte indisponível::<endpoint>` — job green, the portfolio
  panel counts nights per endpoint —; only what the source answered fails,
  red and labelled `Deriva de formato`. Until now any non-success painted
  the panel "the source changed" (`mcp:fonte-indisponivel-nao-e-deriva`).
  For that, `HttpError` carries the `@sbissoli/mcp-upstream` error as
  `cause` and the four clients' `ApiError` carries the `HttpError` as
  `cause` (new optional `options` argument; messages, codes and the
  telemetry class unchanged). `@sbissoli/mcp-upstream` ^0.5.1 (0.5.x only
  adds `entregaDaOrigem`). Tools, `tools/list` and responses unchanged.

## [2.3.0] - 2026-10-15

Provenance contract: step two of 1.3. What 2.2.0 started to ACCEPT in the
listed schema now goes out in the responses, a week later, as the two-step
rollout prescribes. Minor, not patch: one description in `tools/list`
changed (the `notices` key of the provenance block), so `surface.lock.json`
and the `server.json` fingerprint were re-locked; no tool, argument or
output field was added or removed.

### Changed

- **The server emits contract 1.3.** The concise block carries `revision` in
  every response (`current` for every source, with the release cycle as the
  note — CID-10 V2008 included: `final` needs proof from the source),
  `notices` when the source publishes a caveat about the data (the WHO
  warning that the ICD-10 → ICD-11 transition tables are "not intended for
  directly converting data") and `derived` + `derivation_note` when this
  server computed (`find_equivalent` and `harmonize_terms` rankings, the
  `terminology_diff` summary, the Deep Research ranking). The text footer
  gains a "Notices from the source:" or "Values computed by the server…"
  line only in those cases. Without a caveat and without a computation the
  two keys stay absent, not empty.
- **License statements left the per-response `notices`.** The NLM statement
  (RxNorm, ATC, MeSH, LOINC presets), the LOINC §10 notice and the ICD-11
  "served verbatim" line are terms of use, not caveats about the data: the
  NLM Terms of Service *request* the statement from the application, and
  LOINC §10(a) asks an online service to make its notice available "in the
  license or terms of use". They live, verbatim, in NOTICE.md, the README,
  LEIA-ME.md and the `info://licenses` resource (a test now keeps the four
  copies verbatim). The LOINC citation still embeds the §10 notice, so a
  LOINC response carries it once instead of twice.
- **MeSH attribution reworded.** The MeSH license and citation no longer
  present "Courtesy of the U.S. National Library of Medicine" as a credit
  the MeSH terms require — that wording comes from the NLM terms for
  downloaded data; the citation now reads "MeSH (Medical Subject Headings),
  U.S. National Library of Medicine".
- The `notices` description in every tool's `outputSchema` now says what the
  key carries (caveats about the data, not license statements).

### Fixed

- **The per-attempt timeout now covers the response body, not only the
  headers.** An upstream that sent its headers and then stalled the body was
  never cut: the call hung past the 30 s ceiling (15 s for the WHO token)
  for as long as the connection stayed open. The HTTP client read the body
  after the shared fetch had already stopped its timer; it now lets the
  shared fetch read the body inside the attempt. A stalled body ends as
  "timeout of N ms exceeded", like a slow header. Found when nock 15 moved
  its `delay()` from the headers to the body.

## [2.2.0] - 2026-10-08

Provenance contract: step two of 1.2 and step one of 1.3.
`@sbissoli/mcp-provenance` 0.3.0 → 0.4.0 and `@sbissoli/mcp-upstream`
0.4.0 → 0.4.2. **No response changes:** the concise block, the `_meta`
mirror and the text footer are byte-identical to 2.1.2 (tested for every
source).

### Changed

- **The server emits contract 1.2** (`contractVersion: "1.2"`). This server
  never fills `field_sources` — a multi-source response carries one block per
  source — so 1.2 only moves the canonical `contract_version`; nothing on the
  wire changes.
- **The listed `outputSchema` accepts contract 1.3** in every tool's
  provenance block: `notices`, `derived`, `derivation_note` and `revision`,
  all optional, with this server's descriptions (the `revision` sub-fields
  carry the package's text). Connectors can cache the new schema before the
  server emits 1.3 (planned about a week from now).
- Hand-written schema descriptions no longer name a contract version
  ("contract v1.1"/"v1.2" aged with every minor).

### Added

- **`revision` in every source preset** (contract 1.3; not emitted while the
  server speaks 1.2): `current` for every terminology, the bundled CID-10
  V2008 included — `final` needs proof from the source and is future work.
  The `note` reuses what `terminology_versions` already says about each
  source's release cycle.
- Tests: 1.2 leaves the concise block and footer byte-identical; every preset
  carries `revision: current`; the listed schema accepts a full 1.3 block on
  single- and multi-source tools, and rejects a status outside the closed
  vocabulary.

## [2.1.2] - 2026-10-07

The surface fingerprint now ships **in the MCP Registry entry**, so a client can
check it. **No tool, resource, prompt or response changes** — the declared
surface sha is the one locked at 2.1.0 (`167e28ef2332`).

### Added

- `server.json` publishes, under `_meta["io.modelcontextprotocol.registry/publisher-provided"]`,
  the sha256 of the declared surface and which methods answer without a credential
  on the published endpoint (form `mcp-surface/1`, SPEC.md of `@sbissoli/mcp-surface`
  0.5.0). A host can recompute it on first connect and refuse, or ask again, when it
  differs. Idea from two readers of the replay article (Mike Dabydeen and Valentina
  Koniukhova, dev.to).
- `npm run surface:lock` writes the block (`mcp-surface registro`); the lock test fails
  a `server.json` that publishes anything other than the lock.
- `publish.yml`: after `mcp-publisher publish`, `mcp-surface conferir-registro` reads the
  registry entry for this version and compares it with the live endpoint, as a client
  would, without reading the lock. A stale comment about re-syncing `server.json` in
  that job (it no longer does) was removed.
- README / LEIA-ME: how to check it yourself (`verify.mjs`, no dependencies).

## [2.1.1] - 2026-10-06

Dependencies only: MCP SDK 2.1.0 → 2.3.0 at the root and `agents` 0.24.0 →
0.25.0 in the Worker. No response and no schema changes (the surface lock
passed without being rewritten).

### Security

- **GHSA-6qxp-vccf-f47h (high) in `@modelcontextprotocol/client`
  2.0.0–2.1.0** ("OAuth client could send credentials to an authorization
  server chosen by the MCP server"): `client` goes to 2.3.0. Here it is a
  devDependency imported only by tests (no runtime `src/` file), with no
  OAuth flow — the published package never loaded it.
- `source-map-js` 1.2.1 → 1.2.2 (GHSA-68fv-2mgg-jv7q), root and Worker,
  development only.

### Changed

- **`@modelcontextprotocol/server` 2.1.0 → 2.3.0**, `pino` 10.3.1 → 10.4.0,
  and in the Worker **`agents` 0.24.0 → 0.25.0**, `wrangler` 4.147.0.
  `agents` still declares SDK 2.0.0 as an exact peer; with
  `legacy-peer-deps` the Worker resolves the SAME 2.3.0 copy as the root
  (`build:worker-lib` keeps `@modelcontextprotocol/*` external, so this is
  what the deployed bundle loads) — checked at runtime, with both PRs
  combined, before merging.


### Changed

- **Provenance 0.3.0 (contract v1.2), step one: the schema accepts v1.2, the
  server still emits v1.1.** `@sbissoli/mcp-provenance` goes to 0.3.0 and
  `@sbissoli/mcp-upstream` to 0.4.0. Every tool's `outputSchema` now declares
  the OPTIONAL key `field_sources` on the provenance block (eighth key, not in
  `required`; each item with `fields`, `source_url`, `dataset_id`,
  `data_vintage`, `retrieved_at` and an optional `served_from_cache`), and the
  item description of the four multi-source tools (`find_equivalent`,
  `harmonize_terms`, `search`, `validate_codes`) follows the package's v1.2
  wording. **No response changes:** the block keeps `contract_version` 1.1 and
  the same seven keys, byte for byte; `field_sources` is not filled. Switching
  the emission to 1.2 is step two. The shape stays the package's
  `ConciseBlockSchema` — the description walker in `src/provenance.ts` now
  passes through optional keys and keeps array checks (`minItems`), so the
  listed schema matches the package's JSON Schema.
- **The Worker's server card is generated, not hand-copied.**
  `/.well-known/mcp/server-card.json` now comes from
  `@sbissoli/mcp-surface/card` 0.3.0 (shared by the portfolio's servers),
  built from the real `initialize` and `*/list` of the same `buildServer` that
  serves `/mcp`. The card gains `serverInfo` (`name`, `version` and the rest of
  the handshake identity — the shape Smithery documents; the old card put
  `name`/`version` loose at the root) and `authentication`, derived from the
  `semToken` section of `surface.lock.json` (`required: false`). A worker test
  proves the card normalizes to the same sha256 as the locked surface.
  `worker/src/card.ts` is gone.

### Tests

- **The output contract is client-shaped** (a reader's idea,
  https://dev.to/arhancanli/comment/3g4i4). `src/output-contract.test.ts` no
  longer validates against `toolRegistry`'s internal definitions with a
  validator we picked. The real server (`createServer`, the factory both
  transports use) is now driven by the SDK's `Client`, which runs `tools/list`
  and `tools/call` and rejects the result against the **listed** schema, as a
  user's session would. This matters here because the server's runtime output
  validation is permissive on purpose, so only a client catches a dishonest
  schema. The circuit is `@sbissoli/mcp-surface/cliente` 0.2.0, shared by the
  seven servers.
- Adds negative controls on `loinc_details` (a result broken on the wire must be
  rejected, including an extra field — the listed top level is sealed — with the
  `tools/list` trap pinned) and makes the coverage and `outputSchema` checks read
  the listed tools. To prove the gate can fail, announcing LOINC's
  `external_copyright_notice` as a plain string makes the `Client` itself reject
  `loinc_details` and `loinc_search`.

The output-contract change is tests and a dev dependency only.

## [2.0.0] - 2026-10-03

**Breaking: SNOMED CT is retired.** The server now covers six terminologies
(ICD-11, LOINC, RxNorm, MeSH, ATC, CID-10) plus the WHO ICD-10 → ICD-11 tables.
33 tools.

### Removed

- The five SNOMED CT tools — `snomed_search`, `snomed_concept`,
  `snomed_hierarchy`, `snomed_descriptions`, `snomed_ecl` — and
  `map_snomed_to_icd10`. They were off by default (behind `ENABLE_SNOMED_TOOLS`),
  so the default surface never had them.
- **`map_loinc_to_snomed`**, which WAS on the default surface. It only ever
  returned guidance (the mapping needs licensed sources); without SNOMED CT it
  has no purpose.
- The value **`snomed`** from every input that names a terminology:
  `find_equivalent` (`target_terminologies`, `source_terminology`),
  `validate_codes` (`terminology`), `terminology_versions` and
  `terminology_diff` (`terminology`). A request that still sends it gets a
  validation error listing the accepted values — never a silent empty result.
  `find_equivalent` results no longer have a `snomed` key, and
  `terminology_versions` lists 7 terminologies (was 8).
- The Snowstorm client, the `ENABLE_SNOMED_TOOLS` / `SNOMED_BASE_URL` /
  `SNOMED_LANGUAGE` environment variables (also removed from `server.json`),
  the SNOMED rate limiter and the SNOMED provenance source.

### Why

The public IHTSDO Snowstorm host has answered HTTP 410 since 2026-05; SNOMED CT
content needs a license that depends on the user's country; measured usage was
zero; and the half-present terminology misled the third-party catalogs that
describe this server (several counted the SNOMED tools as available). See
PROGRESS.md 15.2 and the README section "SNOMED CT (retired in 2.0.0)" for
alternatives.

### Migrating from 1.x

- Calls to any removed tool fail with "tool not found"; drop them.
- Remove `snomed` from `target_terminologies` / `source_terminology` /
  `terminology` arguments.
- If you relied on `find_equivalent` returning a `snomed` entry (it only ever
  carried the "disabled" note by default), stop reading that key.

### Also

- Handshake instructions, `info://server` (`snomed_enabled` replaced by
  `retired: ["SNOMED CT (2.0.0)"]`), `info://licenses`, README / LEIA-ME,
  NOTICE, PRIVACY, SECURITY, CONTRIBUTING, issue templates and the Worker
  landing page updated. `server.json` also had the ICD-11 release default as
  `2024-01`; it now says `2026-01`, the real default.
- Surface baseline `baselines/surface-stdio-2.0.0.json`; surface lock and
  LobeHub manifest regenerated; tests assert that `snomed` is rejected in all
  four places.

## [1.18.2] - 2026-10-03

Fixes wrong data that `loinc_answers` and `loinc_panels` returned without any
error. Both were reading field names the NLM responses never had.

### Fixed

- **`loinc_answers` returned every answer with an empty `answer_code` and
  `sequence: 0`.** The endpoint, back after its 2026-05 outage, serves
  `AnswerStringID` / `DisplayText` / `SequenceNo` / `Score`; the client read
  `AnswerListId` / `AnswerStringId` / `Sequence`. Answers now carry the LOINC
  answer code (LA…) and their real order, and a new nullable **`score`**
  (PHQ-9 items: "Not at all" = 0 … "Nearly every day" = 3).
- **`loinc_answers` no longer reads an unknown code as "no answers".** The
  endpoint answers 404 both for a valid code without an answer list and for a
  code that does not exist; an empty list is now checked against the code, and
  an unknown one returns a "not found" error.
- **`loinc_panels` numbered every item 0 and marked it `required: false`.** The
  form definition states neither field. Items are now numbered by form position
  (display order), and `required` is `null` ("not stated") instead of an
  invented `false`. The schema field is now nullable.
- Why tests did not catch it: the contract test replayed a hand-written answer
  fixture that used the client's own wrong field names. It is replaced by
  fixtures captured from the live API, and the daily integration suite now
  asserts the answer fields one by one.
- README / LEIA-ME: the `loinc_answers` example used 44249-1, a panel with no
  answer list of its own; it is now 44250-9.
- **The 1.18.0 and 1.18.1 deploy workflows ended in failure even though the
  Worker went live.** The production smoke derives the expected tool count from
  the newest surface baseline, and no baseline had been captured for the new
  tool ("expected 33, got 34"). The failed workflow also skipped the
  post-deploy mcpscore audit. `baselines/surface-stdio-1.18.2.json` is now
  captured, and a new offline test (`src/baseline-sync.test.ts`) fails the PR
  whenever the registered tools and the newest baseline disagree.

## [1.18.1] - 2026-10-03

Fixes `harmonize_terms` for diagnoses, found by testing 1.18.0 live on the
hosted endpoint (ICD-11 needs WHO credentials, so it could not run locally).

### Fixed

- **ICD-11 candidates are scored against the synonyms WHO matched, not only
  the title.** WHO ranks "Essential hypertension, unspecified" (BA00.Z) first
  for "hypertension" because the synonym "hypertension NOS" matches; scoring
  the title alone demoted it below "Ocular hypertension". Each candidate now
  takes the best of its title and the labels WHO reports as matched. The
  winning synonym is shown in the new nullable field `matched_label`.
- **Postcoordinated clusters are left out of ICD-11 candidates** (codes with
  "/" or "&"). "acute myocardial infarction" had returned `BA41.Z&XY6K`
  (periprocedural MI, a more specific concept) labeled `strong`, and
  "type 2 diabetes" had returned "Diabetic polyneuropathy [Type 2 diabetes
  mellitus]". A free-text term names a stem code; clusters are built with
  `icd11_postcoordination`.

## [1.18.0] - 2026-10-03

One new tool; nothing existing changes shape. 34 tools by default (40 with
SNOMED enabled).

### Added

- **`harmonize_terms`** — batch-maps up to 50 free-text terms to standard codes
  in one call: `diagnosis` → ICD-11, `drug` → RxNorm (plus the ATC classes
  RxClass returns for the term), `lab` → LOINC. Per term: the best candidates
  (`max_candidates`, default 3) with `match_score` (the `find_equivalent`
  lexical formula) and `match_type` — `exact` (same words after
  normalization), `strong` (every term word in the title and score ≥ 0.85) or
  `needs_review`; per-row `status` (`matched` / `no_candidates` / `error`);
  `counts` by label; one provenance block per source; a `ranking` field that
  declares the method. More than 50 terms is refused with the instruction to
  split; repeated term+domain pairs are looked up once; one failed lookup only
  marks its own row. It is the term-first companion of `validate_codes`, built
  from the Scripps AI-enablement recipe "Harmonize free-text clinical terms to
  standard codes", which notes nobody had assembled it.
- Decisions measured live against RxNav and Clinical Tables before release:
  - drugs use RxNav `approximateTerm`, not `/drugs.json` (for "metformin" the
    latter returns 134 products, combinations first, and no ingredient);
  - candidates that share no word with the term are dropped ("metfromin" had
    returned "merbromin", an antiseptic);
  - LOINC names starting "Deprecated" are dropped (Clinical Tables leaves
    STATUS empty);
  - `strong` needs a score of 0.85, not 0.8: at 0.8 "Tylenol" → "Tylenol PM",
    a different product, was labeled strong. A one-word term is now exact or
    needs_review.

### Fixed

- README / LEIA-ME said `validate_codes` takes up to 100 codes; the schema has
  always capped it at 50.

## [1.17.2] - 2026-10-03

Tool descriptions and documentation only; no tool, parameter, field, behavior or
message changes. Covers everything since 1.17.1.

### Changed

- **Five tool descriptions rewritten** — the five lowest-rated in Glama's
  per-tool description score (3.6–3.7 of 5): `icd11_postcoordination`,
  `cid10_chapter`, `atc_classify`, `icd11_chapters`, `icd11_lookup`. Each now
  says when to use a sibling tool instead, what comes back on a miss (validation
  error, "not found" error, or an empty list — matching the handlers as they
  are), and the size of the result. Facts that were measured, not assumed:
  `icd11_chapters` returns 28 entries (chapters 01-26 plus sections V and X,
  one WHO request each, partial failures surfaced per entry); CID-10 has 275
  groups across its 22 chapters; `icd11_postcoordination` returns axis counts,
  not the allowed values. The surface lock was regenerated accordingly.
- **README / LEIA-ME** (#67, already on GitHub; now reaches the npm page):
  what the server is not intended for and what leaves your machine (query
  strings go to WHO/NLM; CID-10 and the WHO ICD-10→ICD-11 tables answer locally;
  the hosted endpoint needs no credentials; SNOMED is off by default; not
  OMOP-shaped), and how to record which vocabulary version answered
  (`terminology_versions` + provenance `data_vintage`/`retrieved_at`, `null`
  where the source exposes no release). Fixed the stale line calling
  `map_icd10_to_icd11` "text search, not authoritative".

## [1.17.1] - 2026-10-02

Documentation and packaging only; no tool, parameter, field or message
changes. The npm package page showed the **Portuguese** README: npm always
packs every root `README*` file, ignoring the `files` field (a
`!README.pt-BR.md` negation was tested and does not work), and between the
two it picked the translation.

### Fixed

- **The Portuguese pair is now `LEIA-ME.md`**, outside the `README*` pattern,
  so the tarball ships only `README.md`. It stays at the repository root, so
  its own relative links keep working; the English README link and the
  English/Portuguese parity test point to the new name.
- New test `src/pacote-npm-readme.test.ts`: runs `npm pack --dry-run` and
  requires exactly one README in the package, `README.md` (fails on the old
  layout).

## [1.17.0] - 2026-10-02

Covers everything since 1.16.0, the last version published to npm (no
version was numbered in between). One surface change: `search` and `fetch`
now refuse an unknown parameter instead of dropping it in silence. The rest
is telemetry of the hosted channel and a CI lock; no other tool, parameter,
field or message changes.

### Changed

- **`search` and `fetch` refuse an unknown parameter, naming it**
  (`@sbissoli/mcp-search` ^0.9.0). The package's `searchInputSchema` and
  `fetchInputSchema` are now `z.strictObject`, so the two tools publish
  `additionalProperties: false` and an extra key (`{"query": "diabetes",
  "limit": 5}`) comes back as a validation error that names `limit`, instead
  of being stripped while the caller believes it was applied. This closes,
  for the OpenAI Deep Research pair, the class fixed for the other 31 tools
  on 2026-09-11. Here the refusal goes through the handler
  (`handleToolError`), so it is recorded in telemetry as `contrato`. Gate:
  `src/register.test.ts` no longer exempts `search`/`fetch` from the
  `additionalProperties: false` sweep, and a new case calls `search` with
  `limit`.

### Added

- **Surface fingerprint: surface changed without a version bump = red build
  and refused deploy** (`@sbissoli/mcp-surface`). `surface.lock.json` locks the
  sha256 of `initialize` (instructions, capabilities, identity minus version)
  + tools/resources/templates/prompts of the stdio `createServer`, measured
  with `ENABLE_SNOMED_TOOLS` off (the published configuration), and which
  methods answer WITHOUT A TOKEN on `/mcp` and the owner route, with
  `API_KEY` absent and present. `worker/tests/surface-lock.test.ts` also
  proves the server the Worker builds on its own serves the same surface.
  `deploy-worker.yml` now runs the root and worker suites BEFORE wrangler (it
  only type-checked) and ends with `mcp-surface verificar` against the live
  endpoint; `publish.yml` now runs the tests before npm (it ran none).
  Replay of the published versions in `docs/replay-superficie-2026-10-02.md`.
  Proposed by a reader (dev.to, 3g5m4 and 3g607); mould in bcb-br-mcp.

### Fixed

- **Source failures were recorded as error class `outro`.** Measured on
  2026-09-30 by running the classifier over the text `handleToolError` builds
  ("API error (CODE): ..."): network, abort, 429 ("Rate limit exceeded"), 403
  and 5xx with an HTML body (whose text replaces the status in
  `extractErrorMessage`) all landed in `outro`. The typed error existed in the
  handler's `catch`; only the text reached the hook. `ApiError` now declares
  its class (`NOT_FOUND` → `nao_encontrado`; `RATE_LIMIT`, `AUTH_EXPIRED`,
  and `API_ERROR` without status, 5xx or 403 → `fonte`), `handleToolError`
  attaches it under a non-enumerable symbol key, and the `register.ts` hook
  reads it before the phrase. A 400 and `AUTH_CONFIG_ERROR` declare nothing
  and stay with the phrase. Same fix as bcb-br-mcp (#45), ilo-mcp-server
  (#24), uis-mcp-server (#22) and ibge-br-mcp (#62). Gate:
  `src/classe-do-erro.test.ts`.
- **Hand-built error results now declare their class too** (#60, #62).
  `icd11_lookup` built its own "Entity not found: <code>" result, so a WHO
  404 for `INVALID` was measured as `contrato` (the echoed code matched
  `invalid`) — measured in production on 2026-09-30. `naoEncontrado` now
  declares `nao_encontrado` (`icd11_lookup`, `loinc_details`,
  `mesh_descriptor`, `snomed_concept`); a WHO 200 with `error: true` in
  `icd11_search` declares `fonte`; a `ZodError` declares `contrato` by type;
  the dispatcher's `catch` carries the class it recorded. Guard:
  `src/sem-isError-literal.test.ts` fails on any `isError: true` literal
  outside the helpers. Text the caller reads is unchanged.
- **`search`/`fetch` carry the error class by type** (#61,
  `@sbissoli/mcp-search` 0.8.0). `deepResearchFetch` rethrew `new Error(text)`,
  dropping the class the lookup tool had decided; an unknown id is now
  `nao_encontrado` by type and an upstream failure `fonte`.

## [1.16.0] - 2026-09-28

Contexto: o painel do portfólio acusava `rxnorm_concept` com 84% de erro
(1245 de 1482 chamadas, 13–20/09). Medido na telemetria em 28/09/2026: 97%
desse erro era UMA rede automatizada enumerando RxCUI inexistentes
(`nao_encontrado`) — a ferramenta respondia certo, na borda, inclusive para
os 18 RxCUI que a própria `rxnorm_search` devolve. O que sobrou de real está
abaixo: uma ida morta por chamada e 45 recusas de contrato a chamadores que
queriam a coisa certa.

### Fixed
- **`rxnorm_concept` deixa de pagar uma ida falha por chamada.** O status do
  conceito vinha de `/rxcui/{id}/status.json`, que está morto na origem:
  responde 404 para RxCUI VÁLIDOS (161, 6809 — medido em 28/09/2026). Toda
  consulta fazia duas idas, uma falhava calada, o `retrieval` da proveniência
  contava a ida perdida (`requests: 2`) e o status caía sempre no default
  `Active`. Agora o status vem de `/rxcui/{id}/historystatus.json`
  (getRxcuiHistoryStatus, vivo): `status` de `metaData.status` e
  `remapped_to` de `derivedConcepts.remappedConcept[]` — `remapped_to`, que o
  endpoint morto nunca pôde preencher, passa a sair para conceitos
  `Remapped` (fixture viva 105048, o exemplo da documentação da NLM).
- **Teste de contrato pinado no caso REAL de ausência:** a RxCUI inexistente
  o RxNav responde **200 com `{}`**, não 404 (fixture viva 999999999). O
  teste antigo só cobria o 404, que a origem não emite; ficou como cinto.

### Changed
- **`rxnorm_concept`: RxCUI que o RxNorm não tem é RESPOSTA, não erro
  (decisão do dono, 28/09/2026).** Era a única tool da família que virava
  ausência em `isError: true` — `rxnorm_search` devolve `total_count: 0`,
  `rxnorm_ingredients`/`classes`/`ndc` lista vazia, `atc_lookup` sucesso com
  `found: false`. Agora responde sucesso com corpo explícito: texto que diz o
  que a origem respondeu e como achar o RxCUI certo, e `structuredContent`
  com **`found: false`**, os campos do conceito em `null`, `remapped_to: []`
  e `related_groups: null`, com proveniência (a ida à origem aconteceu). O
  `fetch` do Deep Research decide a ausência por `found` (como já fazia com
  o CID-10) e devolve "not found" em vez de renderizar documento vazio. O
  robô que enumera RxCUI inexistentes deixa de gerar erro na fonte; o que
  ele recebe é a verdade da origem.
- **Entrada tolerante para identificador numérico e booleano em texto — é o
  que muda o contrato publicado, daí o minor.** Medido na produção em
  28/09/2026 (35 dias): TODAS as recusas de contrato de `rxnorm_concept`
  vindas de conectores reais (45) eram `rxcui` como número JSON (`161` em vez
  de `"161"`) e/ou `include_related` como texto (`"true"`). Agora `rxcui`
  aceita string de dígitos OU inteiro não negativo (o handler recebe sempre a
  string) nas quatro tools que o tomam — `rxnorm_concept`,
  `rxnorm_ingredients`, `rxnorm_classes`, `rxnorm_ndc` — e
  `include_related` aceita `true`/`false` ou `"true"`/`"false"`. A mesma regra
  vale para `sctid` nas tools SNOMED (desligadas por padrão; superfície
  publicada não muda). `"abc"`, `161.5`, `-1`, `"yes"` seguem recusados, com
  a mensagem pedagógica que nomeia a regra.

### Surface
- `inputSchema` de `rxnorm_concept`, `rxnorm_ingredients`, `rxnorm_classes`
  e `rxnorm_ndc`: `rxcui` vira `anyOf` [string `^\d+$`, integer ≥ 0].
  `rxnorm_concept.include_related` vira `anyOf` [boolean, enum
  `"true"`/`"false"`] e **perde a chave `default: false`** — o Zod 4 não a
  emite sobre união com transformação (medido nas quatro variantes); o
  default continua valendo no handler e a descrição o diz. Descrições de
  `rxcui` e da tool `rxnorm_concept` dizem que aceitam inteiro.
- `outputSchema` de `rxnorm_concept`: chave obrigatória nova **`found`**
  (boolean); `name`, `synonym`, `tty`, `language`, `suppress`, `umlscui` e
  `status` passam a `string | null` (nulos só quando `found: false`).
  `baselines/surface-stdio-1.16.0.json` vs `1.15.0`: só isso.

## [1.15.0] - 2026-09-27

### Added
- **Diagnóstico de origem no bloco de proveniência (contrato v1.1, chave
  `retrieval`).** Toda resposta passa a dizer *com que dificuldade* o dado
  veio: idas à origem, tentativas somadas e anomalias contornadas (`timeout`,
  `network`, `http_4xx`, `http_5xx`, `rate_limited`, `malformed_body`), com
  `unstable: true` quando houve anomalia — nos três canais
  (`structuredContent.provenance`, espelho `_meta`, rodapé). **Um coletor por
  ORIGEM, não por chamada:** as respostas multi-fonte (`find_equivalent`,
  `validate_codes`, `search`) emitem um bloco por fonte, e o `retrieval` de
  cada bloco é o DAQUELA origem — a anomalia da WHO não contamina o bloco da
  LOINC. `null` para os conjuntos embutidos (CID-10, tabelas de transição) e
  para resposta servida só do cache: quem não mediu não inventa. O token
  OAuth da WHO é infraestrutura e nunca chega a um bloco. Item "Diagnóstico
  de origem" do roadmap técnico; ideia vinda de comentário no dev.to (26/09).

### Changed
- **A ida à origem é do `@sbissoli/mcp-upstream` 0.3.0, o fetch comum do
  portfólio** — quinta adoção, depois de bcb, ibge, ilo e uis. O `HttpClient`
  continua o adaptador dos cinco clientes (modo `response`; a leitura
  leniente do corpo — JSON, senão texto, vazio vira `undefined` — não muda),
  mas o retry sai dos clientes e vai para o pacote, ANTES de o `HttpError`
  virar `ApiError`. **Isso ressuscita o retry por status, que estava morto
  desde sempre:** cada cliente capturava `HttpError` e relançava `ApiError`
  dentro da função que `withRetry` repetia, então a lista
  `[408, 429, 500, 502, 503, 504]` nunca era consultada — só a falha de rede
  por substring (`ECONNRESET`…) repetia, e o timeout ("timeout of 30000ms
  exceeded") não casava com nada. Agora **5xx, 429 (honrando `Retry-After`)
  e falha de rede repetem duas vezes** (3 tentativas, esperas de 1 s e 2 s);
  **timeout NÃO repete** (a tentativa já gastou o teto); 404 e 401 seguem
  sem repetir. Tetos preservados: 30 s por tentativa (WHO, NLM, RxNorm,
  MeSH), 60 s (SNOMED), 15 s (token da WHO); orçamento = teto + 6 s por ida.
  Origens medidas em 27/09/2026 (curl): RxNav, RxClass, MeSH e ClinicalTables
  respondem em 0,5–1,8 s; a WHO é a mais distante (0,7 s só de TCP) e a busca
  ICD-11 autenticada, medida pela borda de produção, leva 4,6 s por consulta
  (5,7 s com o token) — a ida mais lenta do servidor, seis vezes abaixo do teto.
- **User-Agent identificável em TODAS as origens**
  (`medical-terminologies-mcp/<versão> (https://medical.sidneybissoli.com;
  sbissoli76@gmail.com)`) — antes só o cliente SNOMED mandava um.
- **O `outputSchema` do bloco de proveniência é importado do pacote**
  (`ConciseBlockSchema`, com as descrições deste servidor enxertadas), não
  mais transcrito à mão: a transcrição selada com
  `additionalProperties: false` derrubava o gate de contrato de saída em
  TODAS as tools ao subir o contrato (64 falhas). Chave nova chega junto com
  a lib que a emite.
- `@sbissoli/mcp-provenance` `^0.1.0` → `^0.2.0` (contrato v1.1);
  `@sbissoli/mcp-upstream` `^0.3.0` (novo). Mensagem de erro de origem que
  repetiu ganha o sufixo "(after N attempts)".

### Removed
- `src/utils/retry.ts` (`withRetry`/`retryable`): código morto desde a
  origem — ver acima.

### Surface
- `outputSchema` de todas as 33 tools: o nó `provenance` ganha a chave
  obrigatória `retrieval` (objeto ou `null`); nada mais muda
  (`baselines/surface-stdio-1.15.0.json` vs `1.14.0`).

## [1.14.0] - 2026-09-25

Esta versão carrega tudo o que entrou desde a 1.12.1: a 1.13.0 foi numerada no
`package.json` e nunca publicada, a 1.14.0 foi numerada em 23/09 e publicada
em 25/09, e a tag leva o master inteiro.

### Fixed (Worker)
- **A recusa de esquema não era contada — nem como chamada nem como erro
  (só o Worker; o canal stdio não muda).** A reconciliação entre o hook de
  tools e a camada HTTP era por status e supunha que 200 implica hook gravado;
  a recusa do zod é respondida antes do handler, então ninguém gravava.
  Medido em produção em 24/09/2026 pela rota do dono. Agora a reconciliação é
  por NOME contra o recibo do hook, e o desfecho sai do envelope da resposta
  casado por `id` JSON-RPC — erro JSON-RPC dentro de um 200 deixa de sair
  `ok`. Mesmo conserto dos seis servidores (nascido no ilo-mcp-server).
- **A ficha do LobeHub passa a ser presa por teste.** `src/lhm-manifest.test.ts`
  compara `lhm.plugin.json` com o servidor real (`npm run manifest:lhm` o
  regenera). Medido em 25/09/2026: a ficha publicada estava na 1.10.0 com o
  npm em 1.12.1 — o LobeHub só ingere o que `lhm plugin update` publica.

### Added
- **Classe `defeito` na telemetria, e `classifyThrown()`.** `classifyError`
  classifica pela MENSAGEM, e a frase de uma exceção de runtime não casa com
  padrão nenhum do vocabulário: um `TypeError` ia para `outro`, a classe que a
  própria definição do tipo descreve como alarme — *se esta classe crescer, é
  sinal de que falta uma classe*. O sinal honesto é o TIPO do erro (`TypeError`,
  `RangeError`, `ReferenceError`, `SyntaxError` são bug NOSSO, não condição da
  fonte); caçar por texto fossilizaria a mensagem do V8, que muda entre versões
  de Node. `classifyThrown(error)` entra só no `catch`, onde o objeto do erro
  existe. **`classifyError` fica INTACTA** — é ela que recebe mensagem,
  inclusive no contrato do `@sbissoli/mcp-search` —, então nenhum consumidor
  dela muda. Sem mudança de superfície: nenhuma tool, nenhum esquema e nenhuma
  resposta mudam. Conserto nascido no `ibge-br-mcp` 5.1.2 e portado igual aos
  cinco servidores irmãos. A guarda nova (`src/call-shape.test.ts`) prova a
  DIFERENÇA em vez de afirmá-la, com as mensagens saindo da fonte
  (`codigoIcd11NaoEncontrado`) em vez de literais copiados.

### Fixed
- **A busca da CID-10 casava o MIOLO de uma palavra (1.13.0, não publicada).**
  Defeito da mecânica compartilhada, consertado em `@sbissoli/mcp-search` 0.6.0:
  a fronteira passa a valer no INÍCIO da palavra. Medido aqui: `convulsao` caía
  de 41 achados para 6, porque 35 eram ANTIconvulsivantes — envenenamento por
  remédio devolvido a quem perguntou por convulsão.

### Changed
- `publish.yml`: a janela de espera até o npm expor a versão sobe de 100 s para
  10 min, antes do passo do MCP Registry.
- Grupos de dependências menores e de correção (worker e raiz).

## [1.12.1] - 2026-09-16

### Changed
- **A mecânica do vocabulário da CID-10 sobe para `@sbissoli/mcp-search` 0.5.0.**
  `src/clients/cid10-vocabulary.ts` fica só com a tabela medida e os nomes de
  sempre; frases, stopwords, singular, nota e ponta inversa vêm de
  `createVocabulary` (locale `pt-BR`, fonte "a CID-10"). Cinco servidores
  carregavam a mesma receita em cópia — regra da Fase 0. Sem mudança de
  comportamento nem de superfície: os 27 testes do vocabulário e o contrato de
  saída passam iguais.

## [1.12.0] - 2026-09-16

### Fixed
- **`cid10_search` devolvia ZERO quando a palavra do usuário não era a da
  CID-10.** A busca casava o que o usuário escreveu contra o título do código
  como UMA frase literal (sem acento e caixa — isso já estava certo). Quem
  perguntava com a palavra de todo dia não recebia um resultado ruim: recebia
  zero, calado. Medido nas 2.045 categorias + 12.451 subcategorias do dataset
  V2008 embarcado em 16/09/2026: `câncer` **0** × neoplasia maligna 439
  (`câncer de mama` 0 × "Neoplasia maligna da mama"); `ataque cardíaco` 0 ×
  infarto 42; `AVC` 0 × acidente vascular cerebral 4; `pressão alta` 0 ×
  hipertensão 44; `dor de cabeça` 0 × cefaleia 10; `suicídio` 0 × lesão
  autoprovocada 167; `atropelamento` 0 × pedestre 97; `aids` 0 × HIV 40;
  `pedra nos rins` 0 × calculose 16; `convulsão` 0 × convulsões 41;
  `tabagismo`, `maconha`, `crack`, `burnout`, `obeso`, `cachorro`,
  `disfunção erétil`, `dor nas costas`, `escorbuto`, `diabetes tipo 2` 0 —
  com o código existindo sob a grafia da CID-10. A mesma classe medida e
  consertada no ilo (0.6.0), no uis (0.3.0) e no ibge (5.1.0).

  Conserto em `src/clients/cid10-vocabulary.ts`: as palavras casam em AND (não
  mais frase literal: "câncer de mama" acha "Neoplasia maligna da mama"), com
  stopwords do pt-BR fora do AND e plural sem fabricar caco; frases da tabela
  ("pressão alta", "dor de cabeça") viram UM termo antes da quebra; cada
  termo vira um OR das grafias da CID-10 a partir de uma tabela só de par
  **medido**. A tradução é **dita** (`vocabulary_notes` no estruturado, linha
  em itálico no texto) e zero resultado diz o que fazer (menos palavras; o
  vocabulário da CID-10; `icd11_search` para inglês). O índice de `search`
  (Deep Research) recebe a palavra perguntada como keyword do código cujo
  título traz a palavra da fonte. O que a V2008 não traz fica de fora (covid,
  zika): apelido para código inexistente promete o que a fonte não tem.
  Rodado sobre o dataset inteiro pelo código construído: câncer 0 → 497,
  câncer de mama 0 → 12, ataque cardíaco 0 → 42, AVC 0 → 11, pressão alta
  0 → 44, suicídio 0 → 167, aids 0 → 45; covid e zika seguem em 0. 27 testes
  novos em `src/clients/cid10-vocabulary.test.ts` (a fixture é o próprio
  dataset: cada código esperado é conferido por `lookup`); caso novo no
  contrato de saída. **Mudança de superfície:** a descrição de `cid10_search`
  e de `query` dizem a regra nova; o `outputSchema` ganha `vocabulary_notes`
  (opcional). Baseline `surface-stdio-1.12.0.json` capturado.

### Changed
- **Telemetria: sessão e cliente (blobs 9 e 10).** O servidor passa a emitir
  `Mcp-Session-Id` (UUID v4 aleatório) na resposta ao `initialize` e a gravar,
  em cada linha da telemetria, o id que o cliente devolve — o elo que faltava
  para o funil de sessão do painel contar sessões de verdade, e não a razão
  "chamadas por initialize". O handler continua stateless (o SDK não valida
  o cabeçalho nesse modo, conferido em 16/09/2026 nos sete servidores); nada é
  armazenado e o id não identifica pessoa nem máquina. O nome do software
  cliente declarado no `initialize` (`clientInfo.name`, normalizado) vai na
  linha do aperto de mão. PRIVACY.md atualizado.

## [1.11.0] - 2026-09-13

### Fixed

- **`icd11_hierarchy` e `icd11_lookup` deixaram de ter um beco sem saída na
  própria navegação.** `parents` devolve blocos com `code` vazio e um
  `code_range` como `5A10-5A2Y`; pedir os filhos desse bloco dava "not found",
  porque o `/codeinfo/` da OMS só resolve código-folha. Um agente que sobe um
  nível e tenta descer de volta pelo que recebeu batia nisso — e era o erro
  `nao_encontrado` com `code` e `direction` preenchidos que a telemetria
  seguia registrando de uma rede residencial em 11/09/2026, depois que os
  códigos com forma de CID-10 já tinham sido explicados. Três mudanças: um
  intervalo de bloco agora resolve pelo primeiro código do intervalo, subindo
  pelos pais até o ancestral cujo `codeRange` é o pedido (em `lookup()`, então
  vale para as duas tools); `icd11_hierarchy` aceita `uri`, como `icd11_lookup`
  já aceitava, e `language`; a descrição diz as três formas de nomear a
  entidade e manda o código CID-10 para `map_icd10_to_icd11`. Medido ao vivo
  antes do conserto: `5A11` parents ok, `5a11` ok, `BA00.0` children ok,
  `1A00-1A0Z` children NOT_FOUND — o único caso quebrado era o bloco.

- **As 31 tools de terminologia recusam parâmetro que não existe.** Sem isso o
  zod descartava a chave desconhecida em silêncio, o parâmetro que o chamador
  queria usar ficava com o default e a tool respondia OUTRA pergunta com cara
  de resposta. Medido no irmão `ibge-br-mcp` em 11/09/2026: `periodo` no
  singular, que o esquema não tem, devolveu a população de **2026** para uma
  pergunta sobre 2023, sem nenhum aviso — um agente reporta isso como o número
  de 2023. Resposta errada é pior que erro: erro o modelo corrige na chamada
  seguinte, resposta errada vira número em relatório.

  Aqui o `.strict()` faz DUAS coisas de uma vez, porque este servidor valida no
  handler e não no SDK: publica `additionalProperties: false` no JSON Schema
  (via `buildInputSchema`) E faz o `parse` do handler falhar, virando erro
  pedagógico por `handleToolError`. Diferença importante em relação aos irmãos:
  esse erro **passa pela instrumentação** e aparece na telemetria.

  **Mudança de superfície:** as 31 publicam agora `additionalProperties: false`.
  `search`/`fetch` ficam de fora — o contrato é da OpenAI e os esquemas vêm de
  `@sbissoli/mcp-search`. Duas armadilhas no caminho: os dois esquemas com
  `.refine()` (`ICD11LookupParamsSchema`, `RxNormNDCParamsSchema`) precisam do
  `.strict()` no OBJETO, antes do refine, senão ele se perde no `ZodEffects`; e
  `cid10_chapters`, que não tem parâmetro nenhum, monta o esquema inline e
  ficou de fora da primeira passada.

- **`rxnorm_ingredients` falhava 100% das vezes, desde sempre.** O cliente
  pedia os dois term types como `tty: 'IN+MIN'`, e a query é montada por
  `URLSearchParams` (form-urlencoding): o '+' do VALOR sai como `%2B`, e o
  RxNav responde `400 Path or Query Parameter error`. O separador que ele
  espera é o sinal de mais literal. O valor agora é `'IN MIN'` — espaço é o
  caractere que o form-urlencoding serializa como '+', então a URL chega
  correta. Medido pela telemetria: 14 erros em 14 chamadas em 28 dias.
  O teste de contrato passava verde porque o `nock` compara a query
  DECODIFICADA, e `%2B` decodifica exatamente para o '+' que a expectativa
  pedia — a asserção nova lê a URL crua que o `fetch` recebeu.
- **O 404 do WHO deixou de vazar caminho interno e passou a ensinar a saída.**
  `icd11_hierarchy` e `icd11_lookup` eram as duas ferramentas que mais falhavam
  no portfólio (55 erros em 72 chamadas e 30 em 87, 28 dias até 10/09/2026), e
  toda falha era a mesma: chamada bem formada com um código que o ICD-11 não
  tem. A resposta era `Resource not found:
  /release/11/2026-01/mms/codeinfo/E11` — caminho interno da API, igual para
  causas diferentes e sem nenhuma saída, então quem chamou repetia o engano.
  Agora a mensagem nomeia o código e a release, mostra a forma de um código
  ICD-11, e aponta `map_icd10_to_icd11` quando a entrada tem a forma de um
  código CID-10 (letra + dois dígitos, que nenhum código ICD-11 tem) ou
  `icd11_search` em qualquer outro caso.

### Added

- Teste ao vivo de `getIngredients` em `src/integration/` — a lacuna que deixou
  o defeito acima passar: o método nunca esteve na suíte que roda contra as
  APIs reais.

## [1.10.0] - 2026-09-02

### Added

- **`search` e `fetch` — o contrato Deep Research do ChatGPT (OpenAI).** O
  deep research do ChatGPT (e o company knowledge, e os fluxos de pesquisa da
  API Responses) só usa um servidor MCP que exponha exatamente essas duas
  tools, com esses nomes; as 31 ferramentas de terminologia, por mais ricas,
  eram invisíveis para ele. São as únicas sem prefixo de terminologia (nomes
  fixados pela OpenAI; a allowlist vem de `DEEP_RESEARCH_TOOLS` do pacote).
  Contrato, envelope (JSON do objeto em `content[0].text` + `structuredContent`),
  descrições e índice de ranking vêm de `@sbissoli/mcp-search` (0.2.0, com
  `locale: "en"` — superfície inteira em inglês); `src/tools/deep-research.ts`
  é só o adapter: o acervo e o texto do documento.
  - Acervo: CID-10 embutida (2.045 categorias + 12.451 subcategorias como
    `cid10:<código>`, 22 capítulos como `cid10-chapter:<n>`) e os 8 registros
    de versão (`version:<terminologia>`) num índice em memória construído no
    1º uso; mais uma busca ao vivo por `search` em ICD-11, LOINC, RxNorm e
    MeSH (`icd11:<código>`, `loinc:<num>`, `rxnorm:<rxcui>`, `mesh:<D…>`), a
    mesma que o `find_equivalent` faz — fonte que falha (credenciais da OMS
    ausentes numa instalação local, upstream fora) não entra no resultado
    nem na proveniência. SNOMED fica fora: o navegador público foi desativado
    (HTTP 410 em 2026-09-02) e o contrato exige uma página pública para citar.
  - Ranking entre fontes pelo `lexicalScore` do servidor (o método do
    `find_equivalent`), desempate por ordem de fonte e depois de origem —
    determinístico. `fetch` renderiza pelo handler real da terminologia
    (`cid10_lookup`, `cid10_chapter`, `icd11_lookup`, `loinc_details`,
    `rxnorm_concept`, `mesh_descriptor`, `terminology_versions`) e reaproveita
    o Markdown como `text` e os canais de proveniência dele.
  - `url` é sempre a página pública canônica (navegador ICD-10 e ICD-11 da OMS,
    loinc.org, RxNav, MeSH Browser), nunca a API — padrões conferidos ao vivo
    em 2026-09-02; é o que o ChatGPT cita.
  - Proveniência: `search` é multi-fonte (um bloco por fonte que respondeu,
    todos `derived` — a ordem entre fontes é computada aqui); `fetch` carrega o
    bloco da tool que renderizou. O texto das duas é o JSON do contrato, sem o
    rodapé — os portões (`provenance-wiring`, smoke) abrem a exceção por
    allowlist, não por regex.
  - Registro PELO `toolRegistry`, como as outras: a fábrica do pacote é
    apontada para um coletor, e as duas entradas viram par definição/handler
    com JSON Schema pelos mesmos `buildInputSchema`/`buildOutputSchema` e Zod
    no handler via `handleToolError`. Assim o `handle` do `register.ts` cobre
    as duas (coletor de `retrieved_at`, StatsCounter, hook de uso) e todo
    portão derivado do registro as vê sem caso especial.
- `CID10Client.listCategories()`/`listSubcategories()` e `buildMetadata()`
  exportado de `versioning.ts` — os acessores de iteração que o índice pedia.

### Changed

- **Superfície: 31 → 33 tools por padrão (37 → 39 com SNOMED).** Contagens nos
  textos vigiados (`README.md`, `README.pt-BR.md`, `server.json`,
  `package.json`), na landing do Worker (`worker/src/config.ts`, agora também
  vigiada pelo teste de contagens), no CI (39 call sites de
  `toolRegistry.register`) e nas release notes. READMEs en/pt ganharam a seção
  "ChatGPT (Deep Research)" e a subseção "ChatGPT Deep Research (2)" na tabela
  de ferramentas, em paridade.
- `scripts/smoke-mcp.mjs` deriva a contagem esperada do baseline
  `surface-stdio-*.json` mais recente em vez de um literal, e exercita
  `search` → `fetch` (inclusive id desconhecido → erro).
- Baselines recapturados: `surface-{stdio,http-prod}-1.10.0.json`.
- Evals: área `deep-research` no catálogo (`AREA_BY_TOOL`) e fixture `dr-01`.

### Fixed

- **`icd11_lookup` por código devolvia "Unknown" em produção** (e
  `icd11_hierarchy` por código, sem pais nem filhos; `validate_codes` com
  icd11 sem título). O `/codeinfo/{code}` da API da OMS é um resolvedor, não
  uma entidade: responde `{ @id, stemId, code }` e nada mais; a entidade mora
  em `stemId`. O cliente agora segue o `stemId` quando a resposta não traz
  título — código e URI passam a responder a mesma coisa. Achado ao conferir
  `fetch` de `icd11:5A11` na ponta em 2026-09-03; os mocks de contrato e do
  output-contract descreviam o `/codeinfo` como entidade completa e por isso
  nunca reprovaram — agora reproduzem a forma real.
- `search` pulava a dedupe do ICD-11: a busca da OMS devolve o mesmo
  stem sob códigos pós-coordenados (`BD54/5A11`, `5A24/5A11`); medido em
  produção, "type 2 diabetes" trazia o 5A11 quatro vezes. Combinações e
  repetições do mesmo stem ficam fora.
- **`terminology_versions` dizia que a release padrão da ICD-11 era 2024-01**
  enquanto o cliente consultava 2026-01: o padrão vivia em três cópias
  (`who-client.ts`, `provenance.ts`, `tools/versioning.ts`) e uma ficou para
  trás. Agora é `WHO_ICD11_DEFAULT_RELEASE`, exportado pelo cliente e lido
  pelos outros dois; teste pina a tool ao cliente. READMEs e CLAUDE.md
  corrigidos (padrão `2026-01`).

## [1.9.1] - 2026-08-31

Release de metadado e superfície: nenhuma mudança de comportamento nas
ferramentas. Existe porque metadado corrigido só chega ao MCP Registry e aos
diretórios através de uma versão nova.

### Fixed

- **O `server.json` anunciava "37 tools".** A superfície padrão é de **31**; 37
  é só com `ENABLE_SNOMED_TOOLS=true`, e o `README.md` e o `package.json` já
  diziam as duas coisas, e certo. O `server.json` ficou para trás — e é o
  arquivo de maior alcance do repositório, porque é o que o registro publica e o
  que os diretórios copiam. Nada quebrava e nenhum teste reprovava: contagem
  escrita em prosa não tinha quem a conferisse.

### Added

- **`README.pt-BR.md`**, que não existia, em paridade com o inglês: as mesmas
  31 ferramentas citadas e o mesmo esqueleto de seções. O inglês ganhou o link
  recíproco.
- **`docs/artigo-cid10-e-cid11-no-sus.pt-BR.md`**: a estrutura da CID-10 V2008
  em números extraídos do conjunto embutido (22 capítulos, 275 grupos, 2.045
  categorias, 12.451 subcategorias), o que as tabelas de transição da OMS são
  — 11.243 entradas, 1.461 com alternativas — e o que elas não são, e as
  licenças que diferem entre as fontes.
- **`src/contagem-nos-textos.test.ts`**: as três contagens legítimas deste
  servidor (padrão, com SNOMED e por terminologia) conferidas cada uma contra a
  sua própria fonte, as duas primeiras derivadas do registro real montado com a
  flag nos dois estados.

### Changed

- **Landing page** com `meta description`, canonical, og:, JSON-LD
  `SoftwareApplication`, perguntas reais, destaques e links. O idioma principal
  segue em inglês, e o português ganhou seção própria puxando o que o produto
  tem de brasileiro: a CID-10 do DataSUS embutida e os rótulos oficiais em
  português da ICD-11 e do MeSH.


## [1.9.0] - 2026-08-30

Fecha os NOVE achados de conformidade do `mcpscore` e ganha o gate que este
servidor nunca teve. Produção de **163/173 (94,2%) para 173/173 = 100%**; stdio
em 146/148, com zero falhas.

### Added

- `serverInfo` do handshake declara `title`, `icons` e `websiteUrl`. Existiam no
  `server.json` — o que os diretórios copiam — e não no que o cliente recebe.
- Títulos de exibição em resources e prompts. Os resources já tinham nome legível
  ("CID-10 chapters"), então o título É o nome; os prompts têm identificador
  kebab-case e o título é DERIVADO dele, para que um prompt novo não possa
  esquecer.
- Cursor de paginação inválido recusado com JSON-RPC `-32602` nos quatro
  endpoints de lista.
- `server/discover` anuncia todas as revisões atendidas.
- `.github/workflows/mcpscore.yml`: este era o ÚNICO servidor publicado do
  portfólio sem catraca de conformidade — uma regressão aqui não reprovava nada.
  Pisos em 98 (stdio) e 100 (produção).

### Changed

- TypeScript 7.0.2, `zod` 4.5.4, `agents` 0.22 no `worker/`, e o ferramental na
  última estável.

### CI

- `worker/tests/serverinfo-sync.test.ts`: compara a identidade do Worker, da raiz
  e do `server.json` entre si, sem pinar literal. Duas armadilhas por trás dele —
  o `serverInfo` do Worker é OUTRO objeto (no ibge, corrigir só a raiz deixou
  produção em 169/173 com CI verde), e os ícones não podem vir de
  `dist/worker-lib.js`, porque o `allowJs` infere `theme: string` do bundle e
  perde a união que o SDK exige.
- `dependabot.yml` passa a vigiar o `worker/`; Actions agrupadas.

## [1.8.0] - 2026-08-09

Provenance release: every successful response now carries a
machine-readable provenance block (the portfolio's provenance contract
v1.0). All wire-schema changes are additive — tool names, descriptions,
inputs, prompts, and resources are byte-identical to 1.7.0.

### Added

- **Provenance block on every successful tool response** (all 37 tools,
  three channels): `structuredContent.provenance` — source, canonical
  URL, data vintage, real extraction instant, ready-to-use citation, and
  license — plus `structuredContent.attribution` (canonical source
  URLs); an out-of-band mirror in `_meta` under
  `com.sidneybissoli.medical/provenance` and `.../attribution`; and a
  compact text footer appended to the Markdown for text-only clients.
- **One block per source on multi-source responses** — `find_equivalent`
  and `validate_codes` return an ARRAY of provenance blocks, one per
  upstream that answered. License segregation by construction: WHO, NLM,
  Regenstrief, and DataSUS terms are never merged into one block.
- **Real extraction instants through the cache** — responses served from
  cache preserve the ORIGINAL upstream fetch instant in `retrieved_at`
  (plus a `served_from_cache` flag), so citations carry the legally
  relevant extraction date. Bundled datasets (CID-10 V2008, WHO
  transition tables 2025-01) carry their authority in `data_vintage`.
- **Derived-data flagging** — the server-computed `match_score`/`rank`/
  `groups` of `find_equivalent` and the cross-revision summary of
  `terminology_diff` are flagged `derived: true` with a note describing
  exactly what the server computed; everything else is upstream data,
  unaltered.
- **`uri` on `find_equivalent` items** — ICD-11 candidates carry their
  foundation URI and MeSH candidates their descriptor URI (`null` for
  terminologies without one). This closes the ICD-11 license invariant:
  codes and titles always ship together with their URIs.
- **LOINC third-party copyright pass-through** — `loinc_search` and
  `loinc_details` now request `EXTERNAL_COPYRIGHT_NOTICE` from Clinical
  Tables and serve it verbatim when a term carries one (e.g. the PHQ-9's
  Pfizer notice), per LOINC License §10. New nullable
  `external_copyright_notice` field on LOINC items.
- **Tool-selection evals** — live catalog extracted from the real
  registration path, 40 fixtures across the 8 terminology clusters (with
  a pt-BR subset for CID-10 and the official-translation parameters),
  validated offline inside `npm test`.

### Changed

- **`NOTICE.md`, the README "Terminology Licenses" section, and the
  `info://licenses` resource were rewritten as the consolidated
  compliance notice**: WHO's required ICD-11 citation and termination
  clause, the verbatim LOINC §10 notice, the NLM attribution statement,
  the MeSH courtesy line, the DataSUS/CBCD/WHO credit chain for CID-10,
  the WHOCC reference for ATC — and an explicit statement that the two
  bundled datasets are **not** covered by the MIT license.

## [1.7.0] - 2026-08-09

Usability release: ranked unified search, human display names, and server
instructions. All structured-output changes are additive — existing fields
keep their names and shapes.

### Added

- **`find_equivalent` is now a ranked unified search.** Every candidate
  carries `match_score` (lexical similarity to the search term, 0–1) and
  `rank` (one global position across all searched terminologies), computed
  server-side — the upstreams don't expose comparable relevance scores.
  Candidates from different terminologies whose titles are lexically
  identical are clustered in a new `groups` array (conservative: exact
  normalized-title equality only). A new `ranking` object self-describes the
  method, and a new `limit` parameter (1–10, default 5) caps candidates per
  terminology. Items within each terminology now come back ordered by rank
  (best first) instead of upstream order.
- **Human display names (`title`) on all 37 tools** — English throughout,
  Portuguese for the natively Brazilian `cid10_*` tools. Clients that render
  tool lists can now show "Map ICD-10 to ICD-11" instead of
  `map_icd10_to_icd11`. A test gate keeps every tool titled.
- **Server `instructions` on the MCP handshake** (both stdio and the hosted
  Worker): routing map across the seven terminologies, when to use
  `find_equivalent` vs. a dedicated search, where official Portuguese
  content lives, and the honest caveats (guidance-only crosswalks, gated
  SNOMED, retrieval-not-CDS).

### Changed

- **Official pt-BR is now discoverable**: the `language` parameter
  description and the `icd11_search`/`icd11_lookup`/`mesh_search`/
  `mesh_descriptor`/`snomed_search`/`snomed_concept` tool descriptions now
  say explicitly that `language: "pt"` returns the source's official
  Portuguese where it exists (never machine translation), and the README
  gained an "Official Portuguese (pt-BR) content" section.

## [1.6.0] - 2026-08-09

Foundation release: MCP SDK v2 on both transports and the hosted Worker
rebuilt on the maintainer's Fase 0 hosting template. The MCP surface is
untouched — `tools/list`, `prompts/list` and `resources/list` are
byte-identical to 1.5.7 in both modes (31 default / 37 with
`ENABLE_SNOMED_TOOLS`), verified by normalized dumps.

### Changed

- **Migrated from `@modelcontextprotocol/sdk` 1.x to `@modelcontextprotocol/server` 2.0**
  (stdio via `serveStdio`; hosted HTTP via `createMcpHandler`). The new
  `src/register.ts` projects the existing tool/prompt/resource registries onto
  a `McpServer`; the advertised JSON Schemas are passed through verbatim
  (`fromJsonSchema` + permissive validator), so input validation stays in the
  handlers (Zod) and invalid arguments keep returning friendly `isError`
  results instead of protocol errors.
- **Hosted Worker rebuilt on the Fase 0 template** (`worker/`): per-IP rate
  limiting, optional Bearer auth, landing page, `GET /status` (version +
  deploy metadata), `GET /metrics` (new per-tool/per-day usage aggregates,
  UsageTracker Durable Object), MCP server card at
  `/.well-known/mcp/server-card.json`. Same endpoint
  (`https://medical.sidneybissoli.com/mcp`), same worker, additive migration.
- The public `/stats` counter (and `/stats/badge`) is preserved verbatim on
  the original StatsCounter Durable Object — history since 2026-05-13 intact.

### Fixed

- `icd11_postcoordination` now returns `structuredContent` on the
  "no postcoordination info" path (SDK v2 requires structured content on
  every non-error result of a tool that declares an `outputSchema`).

### Removed

- **The `--http` mode of the Node entry point** (and the `Dockerfile` that
  used it). HTTP is the hosted Worker's job; for a local HTTP endpoint run
  `cd worker && npm run dev` (wrangler dev on :8787). The stdio transport —
  what Claude Desktop, IDE clients and `npx medical-terminologies-mcp` use —
  is unchanged.

## [1.5.7] - 2026-06-20

Dependency refresh. Consolidates four Dependabot PRs into one tested
release; no change to tool behavior, the public API, or the emitted
JSON Schema contract.

### Changed

- **Bumped `zod` 3 → 4** (runtime) and dev tooling: `typescript` 5 → 6,
  `@types/node` 20 → 25, `esbuild` → 0.28.1, `vitest` → 4.1.9.
- **Migrated JSON Schema generation to zod 4's native `z.toJSONSchema`.**
  `zod-to-json-schema@3` is built against zod 3's internals and silently
  emits invalid schemas under zod 4, so tool `inputSchema`/`outputSchema`
  now use the native generator (`target: 'draft-07'`, `reused: 'inline'`,
  and the `io: 'input'`/`'output'` projections that match each helper's
  purpose). Same draft-07 shapes as before — pinned by the existing schema
  fixture tests — and the direct `zod-to-json-schema` dependency is dropped
  (still present transitively via the MCP SDK).

## [1.5.6] - 2026-06-20

### Changed

- Re-publish so the sharpened registry `description` introduced for 1.5.5
  actually reaches the MCP Registry. The 1.5.5 publish job built from the
  commit immediately before the description edit, so the registry kept the
  old text. No code or package changes versus 1.5.5.

## [1.5.5] - 2026-06-20

Discovery tuning.

### Changed

- **Sharpened the registry `description`** to lead with plain-language value
  ("Diagnoses, drugs & lab codes: …") before the terminology acronyms, so
  non-expert searches match and the listing ranks better in Smithery search
  and the Toolbox's semantic discovery. All 7 terminology names are retained
  (highest-value keywords); within the registry's 100-char limit. No code or
  API changes.

## [1.5.4] - 2026-06-20

Endpoint move. The hosted server is now reachable at a neutral, rename-proof
custom domain, matching the `<name>.sidneybissoli.com/mcp` convention used
across the maintainer's MCP servers (Phase 15.4).

### Changed

- **Canonical hosted endpoint is now `https://medical.sidneybissoli.com/mcp`.**
  A Cloudflare Workers custom domain mapped to the same Worker. The legacy
  `medical-terminologies-mcp.sidneybissoli.workers.dev` hostname stays enabled
  as a fallback (`workers_dev = true` in `wrangler.toml`), so existing clients
  keep working with no interruption. `server.json`'s `remotes[]`, the README
  hosted-endpoint section + tool-calls badge, `SECURITY.md`, `CLAUDE.md`, and
  the runtime `info://server` / `info://stats` resources now reference the
  custom domain. The npm package name is unchanged.

## [1.5.3] - 2026-06-11

Production incident fix. On 2026-06-10 the hosted Cloudflare Workers
endpoint logged ~227k errors against ~228k requests in 24 hours (99.6%
error rate). Root cause: `GET /mcp` — the Streamable HTTP
server-initiated SSE stream — reached the SDK transport, which returned
a silent, never-closing SSE response. Because this deployment is
stateless with a per-request transport, nothing could ever write to
that stream; the Workers runtime canceled each request as hung
("would never generate a response") and counted it as an error, while
MCP clients (observed: Claude Code) sat in 1 req/s SSE reconnect
loops. POST requests (the actual JSON-RPC traffic) were unaffected
throughout.

### Fixed

- **`GET`/`HEAD` on `/mcp` now returns `405 Method Not Allowed`**
  (with an `Allow: POST, DELETE, OPTIONS` header and a JSON-RPC error
  body) on both entrypoints — the Cloudflare Worker (`src/worker.ts`)
  and the Node Streamable HTTP server (`src/server.ts`). The MCP
  Streamable HTTP spec requires exactly this from servers that do not
  offer a server-initiated SSE stream, and a 405 tells well-behaved
  clients to stop retrying. On Node the same bug leaked one silently
  open connection per `GET`. Regression tests pin the behavior in
  `src/worker.test.ts` and `src/server.http.test.ts`.

### Added

- **CODE_OF_CONDUCT.md** (Contributor Covenant 2.1) and **SECURITY.md**
  (private vulnerability reporting via GitHub Security Advisories) —
  completes the GitHub community-standards checklist that registry
  scanners (Snyk, Socket.dev, OpenSSF) score repositories against.
- **.github/FUNDING.yml** pointing at the maintainer's GitHub Sponsors
  profile — enables the repo Sponsor button and the "Funding" signal
  those same scanners check.

## [1.5.2] - 2026-06-10

Supply-chain hardening release. No tool surface or API changes — the
work is in the dependency tree and the published artifact: axios is
gone (native `fetch` everywhere), and the npm bundle no longer inlines
its dependencies. Production dependency tree shrinks from 119 to ~100
packages.

### Changed

- **Migrated all HTTP clients from axios to native `fetch`** — a new
  ~150-line `HttpClient` wrapper (`src/utils/http.ts`) over the `fetch`
  built into Node >= 20 and Cloudflare Workers replaces axios across the
  WHO, NLM/LOINC, RxNorm, SNOMED and MeSH clients. Removes axios and its
  ~15-package transitive tree from `dependencies` (including
  `follow-redirects` and `form-data`, both with recurring CVE history)
  — the only remaining runtime deps are the MCP SDK, pino, zod and
  zod-to-json-schema. Behavior is unchanged: same retry/backoff
  semantics (network failures and timeouts remain retryable), same
  error-body extraction shapes, same per-request `Accept-Language`
  handling. Contract tests keep using nock, which intercepts native
  fetch since v14.

- **npm bundle no longer inlines dependencies** — the Node build now uses
  esbuild's `--packages=external`, so `dist/index.js` contains only
  project code plus the bundled CID-10 / ICD-10→ICD-11 datasets
  (8.6 MB → 7.5 MB). axios, pino, zod, zod-to-json-schema and the MCP
  SDK resolve from `node_modules` at runtime, exactly as the SDK already
  did. No install-flow change for consumers (the deps were always in
  `dependencies`); the published artifact is now auditable source-shaped
  code, and supply chain scanners attribute each dependency's
  capabilities (network, fs, env access) to that dependency instead of
  to this package. The obsolete `createRequire` banner shim was removed
  along with the last bundled CJS code. The Cloudflare Workers build is
  unchanged — it still inlines everything, as the Workers runtime has no
  `node_modules`.

## [1.5.1] - 2026-06-09

Documentation and discovery-metadata patch. No runtime or API changes —
`dist/` is functionally identical to 1.5.0. Released to refresh the npm
package page and re-publish the MCP Registry manifest.

### Changed

- **README** — added a CodeGuilds discovery badge alongside the existing
  LobeHub and Glama badges. `npx`/npm remains the canonical install path.
- **CLAUDE.md** — documented all five tools registered in
  `src/tools/crosswalk.ts` (the `map_*` handlers plus `validate_codes`
  and `find_equivalent`), and clarified that `map_snomed_to_icd10` is the
  6th SNOMED-gated tool.

## [1.5.0] - 2026-05-13

Adds a public per-tool invocation counter to the hosted Cloudflare
Workers endpoint, surfaced via an HTTP route, an MCP Resource, and
a README badge. Minor bump because the new `info://stats` resource
expands the MCP surface; the change is otherwise additive and
backward-compatible (no breaking changes).

### Added

- **StatsCounter Durable Object** (`src/durable-objects/stats-counter.ts`)
  — single named instance ("global"), persistent counter aggregating
  per-tool invocation counts across all isolates. Survives cold
  starts that an in-memory counter wouldn't. Bound as `STATS` in
  `wrangler.toml` with a v1 migration declaring it as a new
  sqlite-backed class.
- **Cross-runtime stats recorder abstraction** (`src/utils/stats.ts`)
  — abstract `StatsRecorder` interface; default is a Noop used on
  stdio (local installs have no shared counter, by design); Worker
  entry swaps in a DurableObject-backed recorder on first request.
  The dispatcher in `src/server-core.ts` calls `recordInvocation(name)`
  after every successful tool dispatch — fire-and-forget,
  latency-neutral via `ctx.waitUntil` bridged through
  `globalThis.__MCP_WAIT_UNTIL`.
- **`GET /stats`** — full JSON payload (total_invocations, by_tool,
  top_tool, since, as_of, scope). Cached 60s.
- **`GET /stats/badge`** — shields.io endpoint format for the README
  badge. Color tiers: grey (zero) / yellow (<100) / blue (<1000) /
  green (≥1000). Cached 5min.
- **`info://stats` MCP Resource** — same JSON exposed via the MCP
  protocol so Smithery / MCP Inspector / LobeHub can render it in
  listing cards without leaving the marketplace. Returns a "stats
  unavailable on this transport" placeholder on stdio. Resource
  count grows from 3 to 4.
- **README badge** — `tool calls` counter linked to `/stats`. Closes
  PROGRESS.md Phase 11.12.

### Internal

- 15 new tests (7 DO unit tests with Map-backed mock storage;
  5 for the recorder abstraction including the waitUntil bridge;
  3 for the info://stats resource). Total: 324 → 339.

## [1.4.2] - 2026-05-12

Closes the 5th and final axis of the Smithery quality-score rubric
by giving every default tool a real `outputSchema` + `structuredContent`
return path. No new or removed tools (still 31 default / 37 with
SNOMED); the change is purely additive — clients reading only the
existing `content` text continue working.

### Changed

- **All 37 default tools now expose `outputSchema` and return
  `structuredContent`.** The remaining 3 tools in
  `src/tools/crosswalk.ts` — `map_icd10_to_icd11`,
  `map_snomed_to_icd10`, `map_loinc_to_snomed` — gained output
  schemas in `src/types/index.ts`. `map_icd10_to_icd11` now returns
  the full WHO transition-table entry (source ICD-10 row, primary
  ICD-11 mapping, alternative ICD-11 candidates, release metadata)
  as structured data instead of discarding it as markdown — agents
  can consume the mapping without text parsing. The two
  guidance-only tools (`map_snomed_to_icd10`, `map_loinc_to_snomed`)
  return a structured envelope (`status`, `guidance`, authoritative
  sources list) alongside the existing markdown narrative. Closes
  PROGRESS.md Phase 14.6.

### Internal

- 11 new fixtures in `src/types/schemas.test.ts` covering the three
  new output schemas (typical paths + edge cases + one negative
  case each). Total tests: 313 → 324.

## [1.4.1] - 2026-05-12

Metadata-only release tuning the `server.json` surface for the Smithery
quality-score rubric. No code changes, no behavior changes, no new or
removed tools (still 31 default / 37 with SNOMED). Bundle hashes for
`dist/index.js` and `dist/worker.js` are unchanged modulo the embedded
version string.

### Changed

- **`server.json` enriched** — added `title` (`"Medical Terminologies
  MCP"`), `websiteUrl` (pointing at the canonical Medium walkthrough),
  and `icons[]` with dark + light 1024×1024 PNG variants hosted via
  `raw.githubusercontent.com`. Expanded `description` so it lists all
  seven terminologies (the prior copy stopped at MeSH) and mentions
  the authoritative WHO ICD-10→ICD-11 mapping plus the hosted endpoint.
- **Description synced across three files** — `package.json` and
  `SERVER_INFO` in `src/server-core.ts` now match `server.json`. The
  previous copies were missing ATC and CID-10 from the terminologies
  list — drift inherited from 1.0.x.
- **`server.json` `packages[1].version` realigned to `1.4.1`** — the
  streamable-http transport entry had been frozen at `1.2.1` (the
  release where the transport was added) and silently skipped by the
  release tooling since. Both `packages[]` entries now declare the
  current package version.

### Notes

- A 3-of-37 `outputSchema` gap remains in `src/tools/crosswalk.ts`
  (`map_icd10_to_icd11`, `map_snomed_to_icd10`, `map_loinc_to_snomed`).
  Closing it requires new Zod schemas and handler refactors to return
  `structuredContent`, scoped as PROGRESS.md Phase 14.6 and
  deliberately deferred from this metadata-only release.

## [1.4.0] - 2026-05-11

Data-integrity release. Bundles authoritative WHO ICD-10 → ICD-11
transition tables, adds a cross-terminology batch validator, ships
versioning + cross-revision diff tools, and surfaces a per-tool
`language` parameter on the SNOMED and MeSH tools. Tool count grows
from 28 default / 34 with SNOMED (in 1.3.0) to 31 default / 37 with
SNOMED. No breaking changes.

### Changed

- **`map_icd10_to_icd11` now returns an authoritative WHO mapping**
  instead of a text-search heuristic. Bundles the WHO ICD-10 → ICD-11
  transition tables (release 2025-01) as `src/data/icd10-to-icd11.json`
  (5.4 MB raw / 0.95 MB gzipped). 11,243 ICD-10 categories covered,
  including 1,461 with multiple WHO-documented ICD-11 candidates. Tool
  description rewritten to claim authoritativeness; returns null
  (not a fuzzy fallback) when the code isn't in the WHO category table.
  Closes PROGRESS.md Phase 13.1.

### Added

- **`terminology_versions` and `terminology_diff`** — two new MCP tools
  for pipeline maintainers. `terminology_versions` lists name, current
  version, release date, publisher, source URL, changelog URL, update
  cadence, and bundled flag for all 8 terminologies (filterable);
  ICD-10 → ICD-11 reads live from the bundled client, the rest is
  static metadata maintained alongside each release. `terminology_diff`
  is intentionally guidance-only for terminologies without bundled
  historical snapshots (points at the publisher's changelog and the
  update cadence), but surfaces a real cross-revision summary for
  `terminology=icd10`: 1:1 mappings vs splits vs avg alternatives,
  computed from the bundled WHO transition tables via a new
  `ICD10ToICD11MapClient.getStats()` method. Closes PROGRESS.md Phase
  13.6.
- **`validate_codes` cross-terminology batch validator** — new MCP
  tool that accepts up to 50 `{ code, terminology }` pairs and returns
  per-item `{ valid, active, title, replaced_by, source, error }`.
  Designed for retrospective analysis of legacy databases. Covers all
  8 supported terminologies; codes validated in parallel through
  their respective clients (rate limiters serialize within each
  bucket). `replaced_by` is populated today only for ICD-10 codes
  (via the bundled WHO transition tables); `active` carries a real
  boolean for SNOMED and LOINC, null elsewhere. Closes PROGRESS.md
  Phase 13.2.
- `scripts/build-icd10-to-icd11-dataset.mjs` regenerates the bundled
  WHO transition mapping JSON from the WHO `mapping.zip` release. Run
  on each new WHO annual release.
- `src/clients/icd10-icd11-map-client.ts` — in-memory singleton client
  mirroring the CID-10 pattern. Public surface: `lookup(code)`,
  `getVersion()`, `getReleaseDate()`, `getSourceUrl()`, `size()`. Input
  normalization handles dotted ("A07.8"), undotted ("A078"), and
  case-insensitive inputs.
- Per-tool `language` parameter on `snomed_search`, `snomed_concept`,
  `mesh_search`, and `mesh_descriptor` (`icd11_search` and
  `icd11_lookup` already had it). Propagated as the `Accept-Language`
  header on every upstream request. Useful for multi-tenant hosted
  scenarios where the operator isn't the end user — the per-tool
  override layers on top of the `SNOMED_LANGUAGE` env default rather
  than replacing it. Closes PROGRESS.md Phase 11.4.
- Cache keys for SNOMED and MeSH clients now include the resolved
  language so concurrent requests in different locales don't
  cross-contaminate.

## [1.3.0] - 2026-05-11

Adds **MCP Prompts and Resources** to the server's surface, satisfying
the LobeHub validator's outstanding "lists Prompts / lists Resources"
checks. No breaking changes; existing tools and clients are
unaffected.

### Added

- **Prompts** (`prompts/list`, `prompts/get`): three orchestration
  templates that compose existing tools into domain-typical workflows.
  - `find-medical-code` — parallel search across all six default
    terminologies for a clinical concept; honors a `language` hint
    (`pt-BR` prioritizes CID-10).
  - `drug-info` — sequenced RxNorm + ATC lookup compiling normalized
    name, ingredients, therapeutic classes, and WHO ATC code.
  - `cid10-portuguese-lookup` — Brazilian Portuguese ICD-10 lookup
    with chapter context; output formatted in Portuguese.
- **Resources** (`resources/list`, `resources/read`): three
  reference resources served from in-process state.
  - `info://server` — version, tool count, supported terminologies,
    SNOMED feature-flag state, hosted endpoint URL.
  - `info://cid10/chapters` — all 22 CID-10 chapters from the
    bundled DataSUS V2008 dataset.
  - `info://licenses` — per-terminology license disclaimers (ICD-11,
    LOINC, RxNorm, MeSH, ATC, CID-10, SNOMED CT) with the
    lookup-layer caveat.
- **LobeHub badge + Glama badge** on the README, pointing at the
  respective listings.

### Changed

- Server `capabilities` now declares `tools`, `prompts`, and
  `resources` (was tools only). Clients querying capabilities will
  observe the wider surface.
- Meta-test in `src/index.test.ts` generalized to enforce
  side-effect-import coverage for `src/tools/`, `src/prompts/`, and
  `src/resources/` — closing the silent-registration gap for all
  three registries.

## [1.2.1] - 2026-05-10

Maintenance release — no changes to the published package contents
versus 1.2.0. Republished to propagate an updated `server.json` to the
MCP Registry: the new `remotes[]` entry advertises the public
Cloudflare Workers endpoint at
`https://medical-terminologies-mcp.sidneybissoli.workers.dev/mcp`, so
Registry consumers (Glama, mcpservers.org, awesome-mcp-servers, etc.)
see the hosted instance alongside the npm package install paths.

### Changed

- `server.json`: added `remotes[]` with the Workers URL as a
  Streamable HTTP transport, alongside the existing `packages[]`
  entries (npm + stdio, npm + self-hosted streamable-http).

## [1.2.0] - 2026-05-10

Adds **Streamable HTTP transport** alongside the existing stdio transport.
This unblocks hosted-deployment targets (Cloudflare Workers, Smithery,
Docker, LobeHub) that expect HTTP endpoints rather than spawning a child
process. Stdio remains the default — Claude Desktop, IDE integrations,
and `npx`-installed clients continue to work unchanged.

### Added

- `--http` flag (or `MCP_HTTP=true`) boots the server on Streamable HTTP
  via `StreamableHTTPServerTransport` from `@modelcontextprotocol/sdk` in
  stateless mode. `--port N` (or `PORT`) defaults to `3000`; `--host H`
  (or `HOST`) defaults to `127.0.0.1` (containers should pass
  `--host 0.0.0.0`).
- Endpoints: `POST /mcp` for JSON-RPC, `GET /health` for liveness
  (returns `{ status, name, version, tool_count }`), CORS preflight on
  `OPTIONS *`. CORS is permissive by design so browser clients (the MCP
  Inspector web UI, hosted playgrounds) can connect directly.
- `server.json` now declares a second package entry with
  `transport: { type: "streamable-http" }` so MCP Registry consumers
  see both install paths.
- `src/server.http.test.ts` — 4 contract tests covering health probe,
  CORS preflight, JSON-RPC initialize → tools/list round-trip, and
  unknown-route 404.
- README "HTTP transport (hosted / shared deployments)" section with
  flag table, endpoint reference, and a curl + Inspector smoke test.

### Changed

- `src/index.ts` shutdown handler unified into a single `installShutdown`
  helper that races a close function against a 5s timeout — same shape
  for stdio and HTTP, so SIGINT/SIGTERM behavior is consistent across
  transports.

## [1.1.1] - 2026-05-10

Maintenance release — no changes to the published package contents
versus 1.1.0. Republished to validate the npm publish pipeline after
switching to a Bypass-2FA granular access token (the OIDC trusted-
publisher path was unreachable due to a 2FA enrollment gap).

## [1.1.0] - 2026-05-10

This release bundles three threads of work: (1) resolution of an external
P0/P1 audit (sharper schema validation, honest tool framing, OAuth TTL
fix, structured-output adoption); (2) two new terminologies — **ATC** and
**CID-10** — adding 7 tools; and (3) a contract + integration test suite
that surfaced and fixed three silent production regressions (MeSH JSON-LD
shape change, WHO lookup URI bug, `loinc_answers` upstream 404 pinned).

Tool count goes from 21 default / 27 with SNOMED → **28 default / 34 with
SNOMED**. Test count: 243 unit + contract across 13 files, plus 11
live-API integration tests gated by `INTEGRATION_TESTS=1` and run on a
daily cron.

The minor bump (vs. 1.0.2) is justified by the new tool surface and the
SNOMED-tools-off-by-default behavior change (technically breaking for
anyone relying on the historical public Snowstorm endpoint, which is now
upstream HTTP 410 Gone — see Behavior changes below).

### Added

- **Contract tests with `nock` + captured live fixtures** for the 5
  HTTP clients (MeSH, NLM/LOINC, RxNorm/ATC, WHO, SNOMED). 57 new
  tests across `src/clients/*.contract.test.ts`. Fixtures captured
  from the real APIs live in `src/__fixtures__/<api>/`. These pin
  the parsers to current upstream shapes and would have caught the
  MeSH JSON-LD regression that was silently shipping empty data.
- **Integration tests against live APIs** at
  `src/integration/live-apis.integration.test.ts`. Skipped by default;
  enabled with `INTEGRATION_TESTS=1`. Daily cron CI workflow at
  `.github/workflows/integration.yml` runs them and surfaces upstream
  drift close to when it happens. WHO and SNOMED tests skip cleanly
  when their respective creds / flags are absent.
- **ATC (Anatomical Therapeutic Chemical) terminology** via NLM RxClass:
  `atc_classify` (drug name → ATC codes), `atc_lookup` (ATC code at
  level 1-4 → name + level type), `atc_members` (ATC class → member
  drugs). The WHOCC distributes the official ATC base under a paid
  subscription, but RxClass envelopes the same code/name pairs free —
  reuses the existing rxnorm rate limiter, retry, and cache. Substance-
  level codes (7 chars, e.g., `A10BA02`) are surfaced via `atc_classify`
  since RxClass `byId` only exposes ATC1-4.
- **CID-10 (Brazilian translation of ICD-10, DataSUS V2008)** via
  bundled dataset: `cid10_search` (Portuguese text search, diacritic-
  insensitive), `cid10_lookup` (code → official Portuguese name),
  `cid10_chapters` (list 22 chapters), `cid10_chapter` (chapter detail
  with constituent groups). Dataset is frozen — DataSUS has not updated
  V2008 since 2008 — so it ships as `src/data/cid10.json` (~1.9 MB,
  tabular header+rows shape) bundled into `dist/index.js`. No HTTP
  calls; pure in-memory. `scripts/build-cid10-dataset.mjs` regenerates
  the JSON from the DataSUS CSV release on demand.
- Strict Zod input schemas (LOINC `^\d{1,5}-\d$`, SCTID `^\d+$`, MeSH ID
  `^D\d+$`, RxCUI `^\d+$`, ICD-11 lookup code-or-uri refine) now actually
  execute. Each tool's MCP `inputSchema` is derived from the Zod schema
  via `buildInputSchema`, eliminating the previous Zod/JSON-Schema
  duplication.
- `outputSchema` and `structuredContent` on 24 of 27 tools (all except the 3
  guidance-only `map_*` crosswalk tools). Clients that read `structuredContent`
  (MCP spec since 2024-11-05) now get typed objects alongside the markdown
  fallback. Output schemas live in `src/types/index.ts` as Zod and are
  derived to JSON Schema via `zod-to-json-schema`.
- `annotations` (`readOnlyHint`, `idempotentHint`, `openWorldHint`,
  `destructiveHint: false`) declared on every tool so MCP clients can skip
  confirmation prompts and LLMs can call them more freely.
- `WHO_ICD11_RELEASE_ID` env var to override the WHO ICD-11 release at
  startup (was hardcoded to `2024-01`; WHO publishes a new release roughly
  yearly).
- `SNOMED_LANGUAGE` env var to set the `Accept-Language` header for SNOMED
  responses (was hardcoded to `en`; Snowstorm honors localized terms via
  this header).
- Vitest test suite (128 tests across 6 files) covering utility modules
  (`cache`, `rate-limiter`, `retry`, `zod-schema`, `extract-error-message`)
  and Zod input/output schemas with table-driven fixtures.
- CI workflow (`.github/workflows/ci.yml`) running typecheck, tests, and
  build on `pull_request` and pushes to `main`, matrix on Node 20 and 22.
- Dependabot config (`.github/dependabot.yml`) for npm and github-actions
  dependencies, with minor/patch bumps grouped to reduce PR noise.
- `extractErrorMessage(error)` helper handling all common API error body
  shapes (`{message}`, `{error.message}`, `{error_description}`,
  string/HTML bodies with truncation), used by all 5 clients.
- MeSH descriptor parser now populates `MeSHConcept.terms` by resolving
  `meshv:term` references against `meshv:Term` entries in the same JSON-LD
  graph (no extra HTTP cost).
- `mesh_qualifiers` tool now returns populated qualifier labels via
  parallel lookups (rate-limit-bounded, 24h cached).

### Changed

- All `process.stderr.write` writes now route through pino. `LOG_LEVEL` now
  effectively silences routine startup info / retry warnings; previously
  those were unsuppressible.
- MeSH descriptor methods (`getDescriptor`, `getTreeNumbers`,
  `getAllowedQualifiers`) now share a single cached raw-JSON fetch under
  `mesh:raw:<id>`. Cold lookup of all three drops from 3 HTTP requests to 1.
- Graceful SIGINT/SIGTERM handlers now close the MCP transport (with a 5s
  timeout) and flush pino's async destination before exit. Previously
  `process.exit(0)` was called directly, cutting in-flight requests and
  potentially losing buffered logs.
- `getLOINCDetails` now requests up to 10 candidates from Clinical Tables
  instead of 1 before locating the exact-code match. Even with the search
  scoped to `sf=LOINC_NUM`, the API ranks by relevance and could outrank
  the exact code (especially for codes that are prefixes of others, e.g.
  `2-1`), causing `loinc_details` to return null for valid LOINC numbers.
- `find_equivalent`'s `source_terminology` parameter is now consumed as
  documented (excludes that terminology from the search). Was an orphan
  parameter declared in the schema but never read.
- `map_icd10_to_icd11` description and output rewritten in descriptive
  voice to make clear it performs text-similarity search of the ICD-11
  catalog, not authoritative mapping. The `map_loinc_to_snomed` tool got
  the same treatment. The `map_snomed_to_icd10` tool is now gated behind
  the SNOMED toggle (see Removed/Behavior change below).

### Fixed

- **MeSH client rewrite** for the new compact JSON-LD response shape.
  NLM stopped returning `@graph`-wrapped descriptors at some point
  before 2026-05-09; the old parser silently returned empty
  treeNumbers/concepts/qualifiers. The new fan-out architecture
  fetches the descriptor + preferred concept + each term + each
  qualifier as separate cached resources, in parallel under the
  shared rate limiter. `mesh_descriptor`, `mesh_tree`, and
  `mesh_qualifiers` tools now return populated data again.
- WHO `lookup` by URI no longer doubles the `/icd` prefix in the
  request path. The axios baseURL already includes `/icd`, but the
  URI parser was passing the full pathname (including its own
  `/icd`) through, producing `https://id.who.int/icd/icd/...` which
  404s. Matched the correct stripping that `getEntity` already used.
- WHO OAuth token cache TTL now honors the API's real `expires_in` minus
  60s margin (was hardcoded to 50 minutes; would have served stale tokens
  if WHO ever shortened the lifetime).
- Tool registration `version` field now reads from `package.json` at build
  time; previously hardcoded to `1.0.0` in `src/server.ts` and
  `src/clients/snomed-client.ts`'s User-Agent, drifting from
  `package.json` (which was at 1.0.2).
- Hierarchy and chapter fetches in the WHO client now run in parallel via
  `Promise.allSettled` (was sequential `for`-await; rate limiter already
  permitted 5 concurrent requests).
- `extractErrorMessage` replaces the old
  `error.response?.data?.message || error.message` pattern in all 5
  clients, which collapsed to "API error: undefined" on string/HTML
  bodies and OAuth-style errors.

### Removed

- Empty stale `logs.txt` (4 months unmodified, no code path wrote to it).
- `.mcpregistry_registry_token` is no longer tracked. The token lifetime
  was 5 minutes and had already expired by the time the original commit
  landed; rotation was therefore unnecessary, but the file is now
  gitignored via the broader `.mcpregistry_*_token` glob.

### Security

- Re-encoded `README.md` from UTF-16 LE to UTF-8 so the npmjs.com package
  page renders correctly. (Categorized here under "package presentation
  and trust" — the audit lists it as DX/distribution, but a broken README
  on the install page is a real adoption risk.)
- Pinned `@modelcontextprotocol/sdk` from `latest` to `^1.25.2`. Building
  with `latest` left the project exposed to silent breaking changes
  between SDK minors.

### Behavior changes worth calling out

- **SNOMED tools off by default.** `snomed_search`, `snomed_concept`,
  `snomed_hierarchy`, `snomed_descriptions`, `snomed_ecl`, and the
  `map_snomed_to_icd10` crosswalk tool are gated behind
  `ENABLE_SNOMED_TOOLS=true`. The historical default endpoint
  (`browser.ihtsdotools.org`) was retired and now returns HTTP 410 Gone;
  registering tools that always fail would have surfaced 6 broken tools
  to every install. Operators with an IHTSDO license and a self-hosted
  Snowstorm instance enable them via the env var (with `SNOMED_BASE_URL`
  pointing at their instance). See the README's "SNOMED CT setup
  (advanced)" section.

## [1.0.2] - 2026-01-19

### Added

- Structured logging via pino, written to stderr only (preserves the
  MCP stdio protocol on stdout).
- `mcpName` field in `package.json` for MCP Registry compatibility.

### Fixed

- URL path duplication in client requests.

## [1.0.0] - 2026-01-19

Initial public release.

### Added

- 27 MCP tools across five medical terminologies: ICD-11 (5),
  LOINC (4), RxNorm (5), MeSH (4), SNOMED CT (5), plus 4 crosswalk tools.
- Token-bucket rate limiters per upstream API (WHO 5/s, NLM 10/s,
  RxNorm 20/s, SNOMED 10/s).
- In-memory cache with per-data-class TTLs (token, search, lookup,
  static).
- Exponential-backoff retry with jitter, retryable HTTP status codes
  configurable.
- WHO ICD-11 OAuth2 client_credentials flow with token caching.
