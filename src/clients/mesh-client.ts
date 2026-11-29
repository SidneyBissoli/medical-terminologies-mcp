/**
 * MeSH (Medical Subject Headings) API Client
 *
 * Provides access to MeSH through the NLM Linked Data API.
 *
 * @see https://id.nlm.nih.gov/mesh/
 * @author Sidney Bissoli
 * @license MIT
 */

import { HttpClient, HttpError } from '../utils/http.js';
import { cache, CACHE_PREFIX, DEFAULT_TTL } from '../utils/cache.js';
import { rateLimiters } from '../utils/rate-limiter.js';
import { ApiError } from '../types/index.js';
import { extractErrorMessage } from '../utils/extract-error-message.js';

/**
 * MeSH API Configuration
 */
const MESH_CONFIG = {
  /** Base URL for MeSH Linked Data API */
  baseUrl: 'https://id.nlm.nih.gov/mesh',
} as const;

/**
 * MeSH API Client
 *
 * Handles:
 * - Rate limiting (10 requests/second, shared with NLM)
 * - Retry with exponential backoff
 * - Response caching
 */
export class MeSHClient {
  private httpClient: HttpClient;

  constructor() {
    this.httpClient = new HttpClient({
      source: CACHE_PREFIX.MESH,
      baseURL: MESH_CONFIG.baseUrl,
      headers: {
        'Accept': 'application/json',
      },
    });
  }

  /**
   * Makes a request to the MeSH API. `acceptLanguage`, when provided,
   * sets the Accept-Language header for this request only — the NLM
   * MeSH Linked Data API returns `{ "@language", "@value" }` pairs in
   * its JSON-LD responses; honoring Accept-Language lets the upstream
   * filter to the requested locale when translations exist. MeSH's
   * non-English coverage is partial, so callers should expect English
   * fallbacks for most descriptors.
   */
  private async request<T>(
    path: string,
    params: Record<string, string | number | boolean> = {},
    acceptLanguage?: string,
  ): Promise<T> {
    await rateLimiters.nlm.acquire();

    try {
      const response = await this.httpClient.get<T>(path, {
        params,
        ...(acceptLanguage
          ? { headers: { 'Accept-Language': acceptLanguage } }
          : {}),
      });
      return response.data;
    } catch (error) {
      if (error instanceof HttpError) {
        const status = error.status;
        const message = extractErrorMessage(error);

        if (status === 404) {
          throw new ApiError('Resource not found', 'NOT_FOUND', status, undefined, { cause: error });
        }
        if (status === 429) {
          throw new ApiError('Rate limit exceeded', 'RATE_LIMIT', status, undefined, { cause: error });
        }

        throw new ApiError(
          `MeSH API error: ${message}`,
          'API_ERROR',
          status,
          error.data,
          { cause: error }
        );
      }
      throw error;
    }
  }

  // ===========================================================================
  // MeSH Methods
  // ===========================================================================

  /**
   * Searches for MeSH descriptors by label
   *
   * @param term - Search term
   * @param match - Match type: 'exact', 'contains', 'startswith'
   * @param limit - Maximum results (default: 25)
   * @returns Array of matching descriptors
   */
  async searchDescriptors(
    term: string,
    match: 'exact' | 'contains' | 'startswith' = 'contains',
    limit: number = 25,
    language?: string,
  ): Promise<MeSHSearchResult[]> {
    const lang = language ?? 'en';
    const cacheKey = `mesh:search:${term}:${match}:${limit}:${lang}`;

    return cache.getOrSet(
      CACHE_PREFIX.MESH,
      cacheKey,
      async () => {
        const response = await this.request<MeSHLookupResponse>(
          '/lookup/descriptor',
          {
            label: term,
            match,
            limit,
          },
          language,
        );

        if (!response || !Array.isArray(response)) {
          return [];
        }

        return response.map(item => ({
          id: this.extractMeshId(item.resource),
          uri: item.resource,
          label: item.label,
        }));
      },
      DEFAULT_TTL.SEARCH
    );
  }

  /**
   * Finds descriptors through their ENTRY TERMS, for lay words the descriptor
   * label search misses ("heart attack" → D009203 Myocardial Infarction,
   * "bedsore" → D003668 Pressure Ulcer). Measured 2026-11-24 (PROGRESS.md
   * 24.5): `/lookup/descriptor` returned nothing for both, while
   * `/lookup/term` found the entry terms; the term → descriptor step is one
   * SPARQL query (3-8 s live, so callers use this only as a fallback when the
   * label search came back empty). At most 3 terms are mapped.
   */
  async searchDescriptorsByEntryTerm(term: string, limit: number = 5): Promise<MeSHSearchResult[]> {
    return cache.getOrSet(
      CACHE_PREFIX.MESH,
      `mesh:entry-term:${term}:${limit}`,
      async () => {
        const terms = await this.request<MeSHLookupResponse>('/lookup/term', {
          label: term,
          match: 'contains',
          limit: 3,
        });
        if (!Array.isArray(terms) || terms.length === 0) return [];

        const values = terms
          .map((t) => t.resource)
          .filter((u) => /^http:\/\/id\.nlm\.nih\.gov\/mesh\/T\d+$/.test(u))
          .map((u) => `<${u}>`)
          .join(' ');
        if (values === '') return [];
        const query =
          'PREFIX meshv: <http://id.nlm.nih.gov/mesh/vocab#> ' +
          'PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> ' +
          'SELECT DISTINCT ?d ?dLabel ?tLabel WHERE { ' +
          `VALUES ?t { ${values} } ` +
          '{ ?c meshv:term ?t } UNION { ?c meshv:preferredTerm ?t } ' +
          '{ ?d meshv:concept ?c } UNION { ?d meshv:preferredConcept ?c } ' +
          '?d a meshv:TopicalDescriptor . ?d rdfs:label ?dLabel . ?t meshv:prefLabel ?tLabel }';
        const res = await this.request<{
          results?: { bindings?: Array<Record<string, { value: string }>> };
        }>('/sparql', { query, format: 'JSON' });

        const seen = new Set<string>();
        const out: MeSHSearchResult[] = [];
        for (const b of res?.results?.bindings ?? []) {
          const uri = b.d?.value;
          if (!uri || seen.has(uri)) continue;
          seen.add(uri);
          out.push({ id: this.extractMeshId(uri), uri, label: b.dLabel?.value ?? '', matchedTerm: b.tLabel?.value });
        }
        return out.slice(0, limit);
      },
      DEFAULT_TTL.SEARCH,
    );
  }

  /**
   * Gets descriptor details by MeSH ID. Returns the descriptor's label,
   * scope note (sourced from the preferred concept), tree numbers, the
   * preferred concept (with its term labels resolved), and the list of
   * allowable qualifiers (with labels populated).
   *
   * This fans out across several MeSH endpoints in parallel; the NLM
   * Linked Data API exposes each resource separately (descriptor,
   * concept, term, tree number, qualifier) rather than bundling them
   * into a single document. The shared rxnorm/nlm rate limiter bounds
   * concurrency, and each sub-resource is cached separately so
   * subsequent calls in the same session avoid the fan-out cost.
   *
   * @param meshId - MeSH Descriptor ID (e.g., 'D006973')
   * @returns Descriptor details or null if not found
   */
  async getDescriptor(meshId: string, language?: string): Promise<MeSHDescriptor | null> {
    const raw = await this.fetchDescriptorRaw(meshId, language);
    if (!raw) return null;

    const treeUris = toUriArray(raw.treeNumber);
    const qualifierUris = toUriArray(raw.allowableQualifier);
    const conceptUri = typeof raw.preferredConcept === 'string' ? raw.preferredConcept : '';

    // The Linked Data API ignores Accept-Language and sends every language
    // the record has, in no fixed order: D002493 lists Spanish first, and
    // the first value was served as the English heading until 4.3.0
    // (measured 2026-11-28).
    const descriptorLabel = pickLocalized(raw.label, language);

    const [treeNumbers, conceptResolved, qualifiers] = await Promise.all([
      this.resolveTreeNumbers(treeUris, language),
      conceptUri ? this.resolveConcept(conceptUri, language) : Promise.resolve(null),
      this.resolveQualifiers(qualifierUris, language),
    ]);

    return {
      id: meshId,
      uri: `${MESH_CONFIG.baseUrl}/${meshId}`,
      label: descriptorLabel.value,
      labelLanguage: descriptorLabel.language,
      // Scope note lives on the preferred concept, not on the descriptor
      // itself. The descriptor's `annotation` field is an indexer note,
      // not a user-facing definition — using the concept's scopeNote is
      // semantically what tool consumers expect.
      scopeNote: conceptResolved?.scopeNote ?? '',
      treeNumbers,
      // The descriptor only directly references its preferred concept;
      // non-preferred concepts (when they exist) require a SPARQL query
      // beyond the scope of this REST client. Multi-concept descriptors
      // are uncommon — tool users get the preferred concept's label and
      // synonyms, which is the dominant use case.
      concepts: conceptResolved
        ? [
            {
              uri: conceptResolved.uri,
              label: conceptResolved.label,
              isPreferred: true,
              terms: conceptResolved.terms,
            },
          ]
        : [],
      qualifiers,
    };
  }

  /**
   * Gets tree numbers (with their labels resolved) for a descriptor.
   *
   * @param meshId - MeSH Descriptor ID
   * @returns Array of tree numbers
   */
  async getTreeNumbers(meshId: string): Promise<MeSHTreeNumber[]> {
    const raw = await this.fetchDescriptorRaw(meshId);
    if (!raw) return [];
    return this.resolveTreeNumbers(toUriArray(raw.treeNumber));
  }

  /**
   * Gets allowed qualifiers (with labels) for a descriptor. The
   * descriptor only references qualifiers by URI; this method fetches
   * each qualifier's label in parallel and caches them with STATIC TTL
   * since the controlled vocabulary almost never changes.
   *
   * @param meshId - MeSH Descriptor ID
   * @returns Array of allowed qualifiers with labels populated
   */
  async getAllowedQualifiers(meshId: string): Promise<MeSHQualifier[]> {
    const raw = await this.fetchDescriptorRaw(meshId);
    if (!raw) return [];
    return this.resolveQualifiers(toUriArray(raw.allowableQualifier));
  }

  // ===========================================================================
  // Internal: per-resource fetchers (each cached, each respects rate limiter)
  // ===========================================================================

  /**
   * Fetches and caches the raw descriptor JSON-LD once. Multiple public
   * methods (getDescriptor / getTreeNumbers / getAllowedQualifiers) all
   * share a single cached entry, so a tool sequence that calls all three
   * on the same descriptor only fetches once.
   *
   * The NLM endpoint returns compact JSON-LD: top-level fields named in
   * the response's `@context` (e.g., `label`, `treeNumber`,
   * `preferredConcept`, `allowableQualifier`), with no `@graph`. Earlier
   * versions of this client expected a `@graph` array; that shape is
   * gone.
   */
  private async fetchDescriptorRaw(
    meshId: string,
    language?: string,
  ): Promise<MeSHDescriptorRaw | null> {
    const lang = language ?? 'en';
    const cacheKey = `mesh:raw:${meshId}:${lang}`;
    return cache.getOrSet(
      CACHE_PREFIX.MESH,
      cacheKey,
      async () => {
        try {
          const response = await this.request<MeSHDescriptorRaw>(
            `/${meshId}.json`,
            {},
            language,
          );
          return response ?? null;
        } catch (error) {
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            return null;
          }
          throw error;
        }
      },
      DEFAULT_TTL.LOOKUP,
    );
  }

  /**
   * Fetches and caches a concept resource (M-prefixed). The concept
   * holds the user-facing scope note (the descriptor's own `annotation`
   * field is an indexer note, not a definition) plus the references to
   * its terms — non-preferred terms via `term` (URI scalar or array)
   * and the preferred term via `preferredTerm` (single URI).
   */
  private async fetchConceptRaw(
    uri: string,
    language?: string,
  ): Promise<MeSHConceptRaw | null> {
    const lang = language ?? 'en';
    const cacheKey = `mesh:concept:${uri}:${lang}`;
    return cache.getOrSet(
      CACHE_PREFIX.MESH,
      cacheKey,
      async () => {
        try {
          const path = uriToPath(uri);
          if (!path) return null;
          return await this.request<MeSHConceptRaw>(path, {}, language);
        } catch (error) {
          if (error instanceof ApiError && error.code === 'NOT_FOUND') {
            return null;
          }
          throw error;
        }
      },
      DEFAULT_TTL.LOOKUP,
    );
  }

  /**
   * Fetches a term resource and returns its prefLabel. STATIC TTL
   * because terms almost never change once minted.
   */
  private async fetchTermLabel(uri: string, language?: string): Promise<string> {
    const lang = language ?? 'en';
    const cacheKey = `mesh:term:label:${uri}:${lang}`;
    const path = uriToPath(uri);
    if (!path) return '';
    // A failed fetch must not be cached: the factory throws, the cache keeps
    // nothing, and the NEXT call asks the source again. Until 4.3.3 the catch
    // sat inside the factory and a transient failure was stored as '' for the
    // STATIC TTL (24 h).
    try {
      return await cache.getOrSet(
        CACHE_PREFIX.MESH,
        cacheKey,
        async () => {
          const raw = await this.request<MeSHTermRaw>(path, {}, language);
          return this.extractValue(raw?.prefLabel, language) || this.extractValue(raw?.label, language);
        },
        DEFAULT_TTL.STATIC,
      );
    } catch {
      return '';
    }
  }

  /**
   * Fetches a tree number resource. The "label" of a tree number IS the
   * tree number string itself (e.g., `C14.907.489`) — that's the format
   * downstream tools want to display. STATIC TTL.
   */
  private async fetchTreeNumberLabel(uri: string, language?: string): Promise<string> {
    const lang = language ?? 'en';
    const cacheKey = `mesh:tree:label:${uri}:${lang}`;
    const path = uriToPath(uri);
    if (!path) return '';
    // The tree number is also the last segment of its URI
    // (http://id.nlm.nih.gov/mesh/C18.452.394.750). The source's label stays
    // the authority; the URI is the answer when the fetch fails, which is never
    // cached. Until 4.3.3 a transient failure came back as '' and was cached
    // for 24 h: mesh_tree served D003920's first tree with an empty number
    // (found by the per-tool case table, 2026-11-29).
    try {
      const label = await cache.getOrSet(
        CACHE_PREFIX.MESH,
        cacheKey,
        async () => {
          const raw = await this.request<MeSHTreeNumberRaw>(path, {}, language);
          return this.extractValue(raw?.label, language);
        },
        DEFAULT_TTL.STATIC,
      );
      return label || treeNumberFromUri(uri);
    } catch {
      return treeNumberFromUri(uri);
    }
  }

  /**
   * Fetches a qualifier's label. STATIC TTL — qualifiers are part of
   * the controlled vocabulary and almost never change between MeSH
   * releases.
   */
  private async fetchQualifierLabel(qualifierId: string, language?: string): Promise<string> {
    const lang = language ?? 'en';
    const cacheKey = `mesh:qlabel:${qualifierId}:${lang}`;
    // Failure is not cached (see fetchTermLabel).
    try {
      return await cache.getOrSet(
        CACHE_PREFIX.MESH,
        cacheKey,
        async () => {
          const raw = await this.request<MeSHQualifierRaw>(
            `/${qualifierId}.json`,
            {},
            language,
          );
          return this.extractValue(raw?.label, language);
        },
        DEFAULT_TTL.STATIC,
      );
    } catch {
      return '';
    }
  }

  // ===========================================================================
  // Internal: resolvers (fan-out across multiple sub-resources in parallel)
  // ===========================================================================

  /**
   * Given an array of tree-number URIs, fetches each in parallel and
   * returns them with their labels (the tree-number strings) populated.
   */
  private async resolveTreeNumbers(
    uris: string[],
    language?: string,
  ): Promise<MeSHTreeNumber[]> {
    if (uris.length === 0) return [];
    const labels = await Promise.all(uris.map((u) => this.fetchTreeNumberLabel(u, language)));
    return uris.map((uri, i) => ({ uri, treeNumber: labels[i] }));
  }

  /**
   * Given a concept URI, fetches the concept and resolves all its term
   * labels (preferred + non-preferred) in parallel. Returns the concept
   * with terms as an array of plain strings (synonyms), matching the
   * shape the public MeSHConcept type expects.
   */
  private async resolveConcept(
    uri: string,
    language?: string,
  ): Promise<{ uri: string; label: string; scopeNote: string; terms: string[] } | null> {
    const concept = await this.fetchConceptRaw(uri, language);
    if (!concept) return null;

    const termUris: string[] = [];
    if (typeof concept.preferredTerm === 'string') termUris.push(concept.preferredTerm);
    for (const t of toUriArray(concept.term)) termUris.push(t);

    const terms = (
      await Promise.all(termUris.map((t) => this.fetchTermLabel(t, language)))
    ).filter((t) => t.length > 0);

    return {
      uri,
      label: this.extractValue(concept.label, language),
      scopeNote: this.extractValue(concept.scopeNote, language),
      terms,
    };
  }

  /**
   * Given an array of qualifier URIs, fetches each label in parallel.
   */
  private async resolveQualifiers(
    uris: string[],
    language?: string,
  ): Promise<MeSHQualifier[]> {
    if (uris.length === 0) return [];
    const ids = uris.map((u) => this.extractMeshId(u));
    const settled = await Promise.allSettled(
      ids.map((id) => this.fetchQualifierLabel(id, language)),
    );
    return uris.map((uri, i) => ({
      id: ids[i],
      uri,
      label: settled[i].status === 'fulfilled' ? settled[i].value : '',
    }));
  }

  // ===========================================================================
  // Helper Methods
  // ===========================================================================

  /**
   * Extracts MeSH ID from URI. Matches the trailing letter+digits stem
   * (e.g., D006973, M0010859, Q000503, T020937). Returns the input
   * unchanged when the URI doesn't end in that shape (e.g., tree
   * numbers like "C14.907.489" — those don't get an ID extracted; the
   * full URI is used as the cache key).
   */
  private extractMeshId(uri: string): string {
    const match = uri.match(/mesh\/([A-Z]\d+)$/);
    return match ? match[1] : uri;
  }

  /**
   * String value of a JSON-LD property (plain string, `{ "@value",
   * "@language" }` object, or an array of either), in `language` when the
   * record carries it, else English, else the first value. Empty string for
   * anything else.
   */
  private extractValue(prop: unknown, language?: string): string {
    return pickLocalized(prop, language).value;
  }
}

/**
 * Picks one value of a JSON-LD literal property: the `@language` asked for
 * when the record has it, else English, else an untagged string, else the
 * first value. MeSH is published in English; a few records also carry
 * labels in other languages (Portuguese on 13 labels of the whole dataset,
 * SPARQL count of 2026-11-28).
 */
export function pickLocalized(prop: unknown, language?: string): { value: string; language: string | null } {
  const items = Array.isArray(prop) ? prop : prop === undefined || prop === null ? [] : [prop];
  const parsed = items
    .map((item) => {
      if (typeof item === 'string') return { value: item, language: null as string | null };
      if (item && typeof item === 'object' && '@value' in item) {
        const tagged = item as { '@value': unknown; '@language'?: unknown };
        return {
          value: String(tagged['@value']),
          language: typeof tagged['@language'] === 'string' ? tagged['@language'] : null,
        };
      }
      return null;
    })
    .filter((x): x is { value: string; language: string | null } => x !== null);
  const wanted = (language ?? 'en').toLowerCase();
  return (
    parsed.find((x) => x.language?.toLowerCase() === wanted) ??
    parsed.find((x) => x.language?.toLowerCase() === 'en') ??
    parsed.find((x) => x.language === null) ??
    parsed[0] ?? { value: '', language: null }
  );
}

/**
 * Normalizes a JSON-LD field that can be a single URI string, an array
 * of URI strings, or absent into a flat string array. Items that aren't
 * strings are dropped.
 */
function toUriArray(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return [];
}

/**
 * Converts an absolute MeSH URI to the relative path the client uses
 * (paths are relative to the client baseURL `https://id.nlm.nih.gov/mesh`).
 * Appends `.json` if not already present, since the unsuffixed URLs
 * 302-redirect to N-triples.
 */
/** `http://id.nlm.nih.gov/mesh/C19.246` → `C19.246`; '' when the tail is not a tree number. */
function treeNumberFromUri(uri: string): string {
  const tail = uri.replace(/^https?:\/\/id\.nlm\.nih\.gov\/mesh\//, '');
  return /^[A-Z]\d{2}(\.\d{3})*$/.test(tail) ? tail : '';
}

function uriToPath(uri: string): string {
  if (!uri) return '';
  const stripped = uri.replace(/^https?:\/\/id\.nlm\.nih\.gov\/mesh/, '');
  if (!stripped) return '';
  return stripped.endsWith('.json') ? stripped : `${stripped}.json`;
}

// =============================================================================
// MeSH Types
// =============================================================================

/**
 * Search result
 */
export interface MeSHSearchResult {
  id: string;
  uri: string;
  label: string;
  /** Entry term that led to this descriptor (entry-term fallback only). */
  matchedTerm?: string;
}

/**
 * Full descriptor
 */
export interface MeSHDescriptor {
  id: string;
  uri: string;
  label: string;
  /** Language tag of `label` as NLM gives it; null when the value is untagged. */
  labelLanguage: string | null;
  scopeNote: string;
  treeNumbers: MeSHTreeNumber[];
  concepts: MeSHConcept[];
  qualifiers: MeSHQualifier[];
}

/**
 * Tree number
 */
export interface MeSHTreeNumber {
  treeNumber: string;
  uri: string;
}

/**
 * Concept
 */
export interface MeSHConcept {
  uri: string;
  label: string;
  isPreferred: boolean;
  terms: string[];
}

/**
 * Qualifier
 */
export interface MeSHQualifier {
  id: string;
  uri: string;
  label: string;
}

// =============================================================================
// API Response Types
// =============================================================================

type MeSHLookupResponse = Array<{
  resource: string;
  label: string;
}>;

/**
 * Compact JSON-LD descriptor response (the `@context` maps the keys
 * below to vocab URIs; consumers don't need to look at the context
 * because the keys they want are already named in the response).
 */
interface MeSHDescriptorRaw {
  '@id'?: string;
  '@type'?: string;
  label?: unknown;
  // String URI when the descriptor has a single tree number, array of
  // URI strings when it has multiple. Absent on non-topical descriptors.
  treeNumber?: unknown;
  // Single URI; the descriptor's preferred concept resource.
  preferredConcept?: unknown;
  // Single URI; the descriptor's preferred term.
  preferredTerm?: unknown;
  // Array of URIs; the qualifiers permitted to combine with this descriptor.
  allowableQualifier?: unknown;
  // Indexer note. NOT the user-facing scope note (that lives on the
  // preferred concept).
  annotation?: unknown;
}

interface MeSHConceptRaw {
  '@id'?: string;
  '@type'?: string;
  label?: unknown;
  scopeNote?: unknown;
  preferredTerm?: unknown;
  // Non-preferred terms; URI scalar or array.
  term?: unknown;
}

interface MeSHTermRaw {
  '@id'?: string;
  '@type'?: string;
  prefLabel?: unknown;
  label?: unknown;
}

interface MeSHTreeNumberRaw {
  '@id'?: string;
  '@type'?: string;
  // For tree-number resources, `label` holds the tree-number string
  // itself (e.g., "C14.907.489").
  label?: unknown;
}

interface MeSHQualifierRaw {
  '@id'?: string;
  '@type'?: string;
  label?: unknown;
}

/** Singleton client instance */
let meshClientInstance: MeSHClient | null = null;

/**
 * Gets or creates the MeSH API client singleton
 * @returns MeSH API client instance
 */
export function getMeSHClient(): MeSHClient {
  if (!meshClientInstance) {
    meshClientInstance = new MeSHClient();
  }
  return meshClientInstance;
}
