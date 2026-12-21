// Hybrid memory retrieval scoring.
//
// Mirrors the multi-signal retrieval approach used by modern agent-memory
// systems (Mem0 v3, Zep/Graphiti): semantic similarity, BM25/tsvector keyword
// matching and metadata/entity matching are scored in parallel, then fused with
// recency (intent-aware) into one [0, 1] relevance score. Superseded and stale
// memories receive small penalties so current answers rank first.

export interface QueryAnalysis {
  raw: string;
  tokens: string[];
  terms: string[];
  stems: string[];
  identifiers: string[];
  temporal_intent: boolean;
  intent: "exact" | "temporal" | "semantic";
  phrase: string;
}

export interface HybridWeights {
  semantic: number;
  keyword: number;
  entity: number;
  recency: number;
  access: number;
}

export interface EntitySignal {
  score: number;
  matched_terms: string[];
  matched_identifiers: string[];
}

export interface HybridScoreDetails {
  semantic_score: number;
  bm25_score: number;
  entity_score: number;
  recency_score: number;
  recency_days: number | null;
  access_score: number;
  stale: boolean;
  superseded: boolean;
  stale_penalty: number;
  superseded_penalty: number;
  combined_score: number;
  final_score: number;
  threshold: number;
  weights: HybridWeights;
  matched_terms: string[];
  matched_identifiers: string[];
  intent: QueryAnalysis["intent"];
  temporal_intent: boolean;
}

export interface HybridCandidateInput {
  similarity?: number;
  keyword_score?: number | null;
  title?: string | null;
  tags?: string[] | null;
  subject?: string | null;
  summary?: string | null;
  content?: string | null;
  metadata?: Record<string, unknown> | null;
  external_id?: string | null;
  last_confirmed?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  stale_after?: string | null;
  superseded_by?: string | null;
  access_count?: number | null;
  last_accessed_at?: string | null;
}

export interface HybridScoreResult {
  score: number;
  details: HybridScoreDetails;
}

const STOPWORDS = new Set([
  "a",
  "about",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "could",
  "did",
  "do",
  "does",
  "for",
  "from",
  "had",
  "has",
  "have",
  "how",
  "i",
  "in",
  "into",
  "is",
  "it",
  "its",
  "just",
  "me",
  "more",
  "most",
  "my",
  "of",
  "on",
  "or",
  "our",
  "out",
  "over",
  "should",
  "so",
  "some",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "to",
  "too",
  "up",
  "us",
  "very",
  "was",
  "we",
  "were",
  "what",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "why",
  "will",
  "with",
  "would",
  "you",
  "your",
]);

const TEMPORAL_RE =
  /\b(latest|recent|recently|current|currently|now|today|today's|newest|new|updated|last|yesterday|tomorrow|this\s+(?:week|month|year)|stale|expired|outdated)\b/i;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** How much of the remaining (1 - semantic) headroom boosts may fill. */
export const HYBRID_BOOST_STRENGTH = 0.4;

/** Minimum fused score for a full exact-identifier match. */
export const HYBRID_EXACT_IDENTIFIER_FLOOR = 0.65;

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function tokenize(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

/** Light, dependency-free English stemmer for lexical matching. */
export function stemToken(token: string): string {
  let s = token.toLowerCase();
  if (s.length <= 3) return s;
  if (s.endsWith("ies") && s.length > 4) return `${s.slice(0, -3)}y`;
  if (s.endsWith("ing") && s.length > 5) s = s.slice(0, -3);
  else if (s.endsWith("ed") && s.length > 4) s = s.slice(0, -2);
  else if (s.endsWith("es") && s.length > 4) s = s.slice(0, -2);
  else if (s.endsWith("s") && !s.endsWith("ss") && s.length > 3) {
    s = s.slice(0, -1);
  }
  if (s.length > 4 && s.endsWith("e")) s = s.slice(0, -1);
  return s;
}

function tokenMatches(queryTerm: string, docToken: string): boolean {
  if (queryTerm === docToken) return true;
  const qs = stemToken(queryTerm);
  const ds = stemToken(docToken);
  if (qs === ds) return true;
  const min = Math.min(qs.length, ds.length);
  if (
    min >= 3 &&
    Math.abs(qs.length - ds.length) <= 3 &&
    (qs.startsWith(ds) || ds.startsWith(qs))
  ) {
    return true;
  }
  return false;
}

function looksLikeIdentifier(rawToken: string): boolean {
  const token = rawToken.toLowerCase();
  if (token.length >= 16) return true;
  if (/[._:\-]/.test(rawToken)) return true;
  if (/\d/.test(rawToken)) return true;
  if (/[a-z][A-Z]/.test(rawToken)) return true;
  if (/^[A-Z][A-Z0-9_-]{7,}$/.test(rawToken)) return true;
  return false;
}

export function analyzeQuery(query: string): QueryAnalysis {
  const raw = query ?? "";
  const rawWords = raw.match(/[A-Za-z0-9_]+(?:[._:\-][A-Za-z0-9_]+)*/g) ?? [];
  const identifiers = [...new Set(
    rawWords
      .filter((word) => looksLikeIdentifier(word))
      .map((word) => word.toLowerCase()),
  )];

  const tokens = tokenize(raw);
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (STOPWORDS.has(token)) continue;
    if (token.length < 2 && !/\d/.test(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    terms.push(token);
  }
  const stems = [...new Set(terms.map(stemToken))];
  const temporalIntent = TEMPORAL_RE.test(raw);
  const intent: QueryAnalysis["intent"] = identifiers.length > 0
    ? "exact"
    : temporalIntent
    ? "temporal"
    : "semantic";
  return {
    raw,
    tokens,
    terms,
    stems,
    identifiers,
    temporal_intent: temporalIntent,
    intent,
    phrase: terms.join(" "),
  };
}

export function weightsFor(analysis: QueryAnalysis): HybridWeights {
  if (analysis.intent === "exact") {
    return { semantic: 1, keyword: 0.18, entity: 0.24, recency: 0.03, access: 0.03 };
  }
  if (analysis.intent === "temporal") {
    return { semantic: 1, keyword: 0.1, entity: 0.12, recency: 0.3, access: 0.03 };
  }
  return { semantic: 1, keyword: 0.12, entity: 0.15, recency: 0.05, access: 0.04 };
}

/**
 * Postgres ts_rank_cd(..., 32) already normalizes rank to rank / (rank + 1),
 * so the returned value is already in [0, 1]. Clamp it instead of applying a
 * second compression curve, which keeps strong keyword matches separated from
 * weak overlaps.
 */
export function normalizeBm25(raw: number | null | undefined): number {
  if (!raw || !Number.isFinite(raw) || raw <= 0) return 0;
  return clamp01(raw);
}

interface DocProfile {
  tokens: string[];
  rawSet: Set<string>;
  stemSet: Set<string>;
  bigrams: Set<string>;
}

function profileOf(text: string, maxTokens = 6000): DocProfile {
  const tokens = tokenize(text).slice(0, maxTokens);
  const rawSet = new Set(tokens);
  const stems: string[] = [];
  for (const token of tokens) stems.push(stemToken(token));
  const bigrams = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i++) {
    bigrams.add(`${stems[i]} ${stems[i + 1]}`);
  }
  return { tokens, rawSet, stemSet: new Set(stems), bigrams };
}

function profileMatches(profile: DocProfile, term: string): boolean {
  const stem = stemToken(term);
  if (profile.rawSet.has(term) || profile.stemSet.has(stem)) return true;
  for (const token of profile.tokens) {
    if (tokenMatches(term, token)) return true;
  }
  return false;
}

export function evaluateEntitySignal(
  analysis: QueryAnalysis,
  hit: HybridCandidateInput,
): EntitySignal {
  const terms = analysis.terms;
  if (terms.length === 0 && analysis.identifiers.length === 0) {
    return { score: 0, matched_terms: [], matched_identifiers: [] };
  }

  const title = hit.title ?? "";
  const subject = hit.subject ?? "";
  const tags = (hit.tags ?? []).join(" ");
  const summary = hit.summary ?? "";
  const content = hit.content ?? "";
  let metadataText = "";
  if (hit.metadata) {
    try {
      metadataText = JSON.stringify(hit.metadata);
    } catch {
      metadataText = "";
    }
  }
  const externalId = hit.external_id ?? "";
  const metaText = `${subject} ${tags} ${externalId} ${metadataText}`;
  const bodyText = `${summary} ${content}`;
  const blob = `${title} ${metaText} ${bodyText}`.toLowerCase();

  const titleProfile = profileOf(title, 400);
  const metaProfile = profileOf(metaText, 400);
  const bodyProfile = profileOf(bodyText, 6000);

  const matchedTerms: string[] = [];
  let titleHits = 0;
  let metaHits = 0;
  let bodyHits = 0;
  for (const term of terms) {
    const inTitle = profileMatches(titleProfile, term);
    const inMeta = profileMatches(metaProfile, term);
    const inBody = profileMatches(bodyProfile, term);
    if (inTitle || inMeta || inBody) matchedTerms.push(term);
    if (inTitle) titleHits++;
    if (inMeta) metaHits++;
    if (inBody) bodyHits++;
  }
  const total = Math.max(1, terms.length);
  const titleCoverage = titleHits / total;
  const metaCoverage = metaHits / total;
  const bodyCoverage = bodyHits / total;

  const matchedIdentifiers: string[] = [];
  let identifierScore = 0;
  if (analysis.identifiers.length > 0) {
    const containsIdentifier = (text: string, id: string): boolean => {
      const lower = text.toLowerCase();
      if (lower.includes(id)) return true;
      // Allow field-prefixed queries (e.g. external_id:config:main-model) to
      // match the remaining identifier suffix stored in content/metadata.
      // Only strip leading field prefixes; never match a generic single part.
      if (id.includes(":")) {
        const parts = id.split(":");
        for (let i = 1; i < parts.length; i++) {
          const suffix = parts.slice(i).join(":");
          if (suffix.length >= 4 && lower.includes(suffix)) return true;
        }
      }
      return false;
    };
    for (const id of analysis.identifiers) {
      if (containsIdentifier(blob, id)) matchedIdentifiers.push(id);
    }
    const fraction = matchedIdentifiers.length / analysis.identifiers.length;
    if (matchedIdentifiers.length > 0) {
      const metadataJoined = `${title} ${subject} ${tags} ${
        hit.external_id ?? ""
      } ${metadataText}`;
      const metadataHasIdentifier = matchedIdentifiers.some((id) =>
        containsIdentifier(metadataJoined, id)
      );
      identifierScore = metadataHasIdentifier ? 1 : 0.75 + 0.25 * fraction;
      if (fraction < 1) identifierScore *= fraction;
    }
  }

  const normalizedTerms = terms.map(stemToken);
  let bigramMatch = false;
  if (normalizedTerms.length >= 2) {
    for (let i = 0; i < normalizedTerms.length - 1; i++) {
      const pair = `${normalizedTerms[i]} ${normalizedTerms[i + 1]}`;
      if (
        titleProfile.bigrams.has(pair) ||
        metaProfile.bigrams.has(pair) ||
        bodyProfile.bigrams.has(pair)
      ) {
        bigramMatch = true;
        break;
      }
    }
  }

  const subjectLower = subject.trim().toLowerCase();
  const phrase = analysis.phrase;
  const subjectExact = subjectLower !== "" &&
    (subjectLower === phrase || (terms.length > 0 && terms.every((term) =>
      profileMatches(metaProfile, term)
    )));

  let score = 0;
  if (subjectExact) score = Math.max(score, 1);
  if (bigramMatch) score = Math.max(score, 0.85);
  score = Math.max(
    score,
    identifierScore,
    titleCoverage * 0.95,
    metaCoverage * 0.85,
    bodyCoverage * 0.55,
  );

  // When the query carries explicit identifiers, sharing generic words like
  // "config" or "model" must not look like an identifier match. Gate partial
  // and missing identifier matches so exact-ID hits rank cleanly above them.
  if (analysis.identifiers.length > 0) {
    if (matchedIdentifiers.length === 0) {
      score = Math.min(score * 0.25, 0.25);
    } else if (matchedIdentifiers.length < analysis.identifiers.length) {
      score = Math.max(identifierScore, score * 0.6);
    } else {
      score = Math.max(score, identifierScore);
    }
  }

  return {
    score: clamp01(score),
    matched_terms: matchedTerms,
    matched_identifiers: matchedIdentifiers,
  };
}

/** Exponential recency decay over last_confirmed/updated_at/created_at. */
export function recencyScore(
  input: Pick<HybridCandidateInput, "last_confirmed" | "updated_at" | "created_at">,
  now = Date.now(),
  halfLifeDays = 60,
): { score: number; days: number | null } {
  const stamp = input.last_confirmed ?? input.updated_at ?? input.created_at ?? null;
  const parsed = stamp ? Date.parse(stamp) : NaN;
  if (!Number.isFinite(parsed)) return { score: 0.4, days: null };
  const days = Math.max(0, (now - parsed) / 86_400_000);
  return {
    score: clamp01(Math.pow(0.5, days / halfLifeDays)),
    days: round4(days),
  };
}

/**
 * Usage/popularity signal from access_count + last_accessed_at. Frequently and
 * recently used memories get a small boost; unused memories score 0.
 */
export function accessScore(
  input: Pick<HybridCandidateInput, "access_count" | "last_accessed_at">,
  now = Date.now(),
  halfLifeDays = 45,
): number {
  const count = Math.max(0, Number(input.access_count ?? 0));
  if (!Number.isFinite(count) || count <= 0) return 0;
  const frequency = clamp01(Math.log1p(count) / Math.log1p(20));
  const stamp = input.last_accessed_at ? Date.parse(input.last_accessed_at) : NaN;
  const recent = Number.isFinite(stamp)
    ? clamp01(Math.pow(0.5, Math.max(0, now - stamp) / (halfLifeDays * 86_400_000)))
    : 0;
  return clamp01(0.6 * frequency + 0.4 * recent);
}

export function scoreHybridCandidate(
  input: HybridCandidateInput,
  analysis: QueryAnalysis,
  opts: { threshold: number; now?: number } = { threshold: 0.35 },
): HybridScoreResult {
  const now = opts.now ?? Date.now();
  const weights = weightsFor(analysis);
  const semantic = clamp01(Number(input.similarity ?? 0));
  const bm25 = normalizeBm25(input.keyword_score);
  const entity = evaluateEntitySignal(analysis, input);
  const recency = recencyScore(input, now);
  const access = accessScore(input, now);
  const staleStamp = input.stale_after ? Date.parse(input.stale_after) : NaN;
  const stale = Number.isFinite(staleStamp) && now > staleStamp;
  const superseded = Boolean(input.superseded_by);
  const stalePenalty = stale ? 0.03 : 0;
  const supersededPenalty = superseded ? 0.08 : 0;

  // Semantic similarity is the base score. Keyword/entity/recency/access
  // signals fill part of the remaining headroom, so a lexical match lifts a
  // decent semantic hit without eroding the meaning of the min_score
  // threshold (a pure semantic hit keeps its cosine score).
  const boostWeightSum = weights.keyword + weights.entity + weights.recency +
    weights.access;
  const hasLexicalQuery = analysis.terms.length > 0 ||
    analysis.identifiers.length > 0;
  const boostSignal = hasLexicalQuery && boostWeightSum > 0
    ? (bm25 * weights.keyword + entity.score * weights.entity +
      recency.score * weights.recency + access * weights.access) / boostWeightSum
    : 0;
  let combined = clamp01(
    semantic + (1 - semantic) * boostSignal * HYBRID_BOOST_STRENGTH,
  );
  const fullIdentifierMatch = analysis.identifiers.length > 0 &&
    entity.matched_identifiers.length === analysis.identifiers.length;
  if (fullIdentifierMatch) {
    // Exact identifier matches are deterministic evidence; guarantee they are
    // recalled as confident hits even when vector similarity is weak or the
    // memory is old.
    combined = Math.max(combined, HYBRID_EXACT_IDENTIFIER_FLOOR);
  }
  const finalScore = clamp01(combined - stalePenalty - supersededPenalty);

  return {
    score: finalScore,
    details: {
      semantic_score: round4(semantic),
      bm25_score: round4(bm25),
      entity_score: round4(entity.score),
      recency_score: round4(recency.score),
      recency_days: recency.days,
      access_score: round4(access),
      stale,
      superseded,
      stale_penalty: stalePenalty,
      superseded_penalty: supersededPenalty,
      combined_score: round4(combined),
      final_score: round4(finalScore),
      threshold: opts.threshold,
      weights,
      matched_terms: entity.matched_terms,
      matched_identifiers: entity.matched_identifiers,
      intent: analysis.intent,
      temporal_intent: analysis.temporal_intent,
    },
  };
}
