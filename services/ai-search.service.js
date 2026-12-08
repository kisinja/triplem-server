const crypto = require("node:crypto");

const { AppError } = require("../middleware/error-handler");

const { getAIConfig, generateStructured } = require("../config/groq");

const {
  SEARCH_INTENT_SCHEMA,
  RANKING_SCHEMA,
  SEARCH_INTENT_PROMPT,
  RANKING_PROMPT,
} = require("../prompts/ai-search.prompt");

const {
  validateSearchIntent,
  buildValidatedFilters,
} = require("../validators/ai-search.validator");

const {
  tmdbGet,
  searchTmdb,
  searchPeople,
  DEFAULT_LANGUAGE,
} = require("./tmdb.service");

const { getGenres, discoverContent } = require("./discovery.service");

const { getPersonCredits } = require("./people.service");

const { remember } = require("../utils/search-cache");

const {
  normalizeTitle,
  deduplicateResults,
} = require("../utils/normalize-catalogue");

const { getBlockedTitleSet } = require("../utils/blocked-titles");

// ==============================================
// CONFIGURATION
// ==============================================

const MAX_CANDIDATES = 48;
const MAX_DETAIL_CHECKS = 32;
const DETAIL_CONCURRENCY = 4;

const TMDB_METADATA_TTL = 60 * 60 * 1000;

// Increment when changing prompts or AI behaviour.
const PIPELINE_VERSION = "v3";

// ==============================================
// GENERAL HELPERS
// ==============================================

function titleKey(item) {
  return `${item.type}:${item.tmdbId}`;
}

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

function getMediaTypes(type) {
  return type === "all" ? ["movie", "tv"] : [type];
}

function hash(value) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex");
}

async function cachedTmdb(path, params = {}, ttl = TMDB_METADATA_TTL) {
  const key = JSON.stringify(["ai-search", "tmdb", path, params]);

  return remember(key, () => tmdbGet(path, params), ttl);
}

// ==============================================
// RESPONSE HELPERS
// ==============================================

function createResponse({
  request,
  plan,
  results = [],
  status = "ok",
  ranking = "none",
  message,
  reference = null,
}) {
  return {
    success: true,

    query: request.query,

    type: plan.type,
    mode: plan.mode,

    status,
    ranking,

    message,

    reference,

    filters: {
      type: plan.type,

      movieGenreIds: plan.movieGenreIds,
      tvGenreIds: plan.tvGenreIds,

      genreMatch: plan.genreMatch,

      country: plan.country || null,
      language: plan.language || null,

      yearFrom: plan.yearFrom || null,
      yearTo: plan.yearTo || null,

      minRating: plan.minRating,

      minRuntime: plan.minRuntime || null,
      maxRuntime: plan.maxRuntime || null,

      sort: plan.sort,
    },

    count: results.length,
    results,
  };
}

// ==============================================
// STEP 1 — INTERPRET USER REQUEST
// ==============================================

async function interpretRequest(request, userId) {
  const config = getAIConfig();

  const genres = await getGenres("all");

  const currentYear = new Date().getUTCFullYear();

  const cacheKey = hash([
    PIPELINE_VERSION,
    "intent",
    userId,
    config.model,
    request.query,
    request.type,
    currentYear,
    genres,
  ]);

  return remember(
    `ai:intent:${cacheKey}`,
    async () => {
      const output = await generateStructured({
        name: "triple_m_search_intent",

        schema: SEARCH_INTENT_SCHEMA,

        system: SEARCH_INTENT_PROMPT,

        input: {
          query: request.query,
          requestedType: request.type,
          currentYear,
          genres,
        },
      });

      return validateSearchIntent(output, request, genres);
    },
    config.cacheTtlMs,
  );
}

// ==============================================
// STEP 2 — RESOLVE REAL TMDB KEYWORDS
// ==============================================

async function resolveKeywords(keywords) {
  const results = await Promise.all(
    keywords.slice(0, 3).map(async (keyword) => {
      const data = await cachedTmdb("/search/keyword", {
        query: keyword,
        page: 1,
      });

      const matches = Array.isArray(data?.results) ? data.results : [];

      const exact = matches.find(
        (item) => normalizeText(item.name) === normalizeText(keyword),
      );

      return Number.isSafeInteger(exact?.id) && exact.id > 0 ? exact.id : null;
    }),
  );

  return [...new Set(results.filter(Boolean))];
}

// ==============================================
// RESOLVE REAL TITLES
// ==============================================

async function resolveTitle(title, type = "all", year = 0) {
  const types = getMediaTypes(type);

  const pages = await Promise.all(
    types.map(async (mediaType) => {
      const data = await searchTmdb(mediaType, title, { page: 1 });

      return (data?.results ?? [])
        .map((item) => normalizeTitle(item, mediaType))
        .filter(Boolean);
    }),
  );

  const expectedTitle = normalizeText(title);

  const matches = deduplicateResults(pages.flat()).filter((item) => {
    const exact =
      normalizeText(item.title) === expectedTitle ||
      normalizeText(item.originalTitle) === expectedTitle;

    if (!exact) return false;

    if (year && Number(item.year) !== year) {
      return false;
    }

    return true;
  });

  // Do not silently choose between ambiguous
  // movies or remakes with the same title.
  return matches.length === 1 ? matches[0] : null;
}

// ==============================================
// RESOLVE REAL PEOPLE
// ==============================================

async function resolvePerson(name) {
  const data = await searchPeople(name, {
    page: 1,
  });

  const expected = normalizeText(name);

  const results = Array.isArray(data?.results) ? data.results : [];

  const exact = results.filter(
    (item) =>
      item.adult !== true &&
      Number.isSafeInteger(item.id) &&
      item.id > 0 &&
      (normalizeText(item.name) === expected ||
        normalizeText(item.original_name) === expected),
  );

  const unique = [
    ...new Map(exact.map((person) => [person.id, person])).values(),
  ];

  if (unique.length !== 1) {
    return null;
  }

  return {
    tmdbId: unique[0].id,
    name: unique[0].name,
  };
}

// ==============================================
// LOCAL FILTER VERIFICATION
// ==============================================

function matchesBasicFilters(item, filters) {
  if (!item || item.type !== filters.type) {
    return false;
  }

  const year = Number(item.year);

  if (filters.yearFrom && (!year || year < filters.yearFrom)) {
    return false;
  }

  if (filters.yearTo && (!year || year > filters.yearTo)) {
    return false;
  }

  if (
    filters.minRating > 0 &&
    (item.voteAverage == null || item.voteAverage < filters.minRating)
  ) {
    return false;
  }

  if (
    filters.minVotes > 0 &&
    (item.voteCount == null || item.voteCount < filters.minVotes)
  ) {
    return false;
  }

  if (filters.language && item.originalLanguage !== filters.language) {
    return false;
  }

  if (filters.genres.length > 0) {
    const available = item.genreIds ?? [];

    const matches =
      filters.genreMatch === "all"
        ? filters.genres.every((id) => available.includes(id))
        : filters.genres.some((id) => available.includes(id));

    if (!matches) return false;
  }

  return true;
}

// ==============================================
// VERIFY COUNTRY AND RUNTIME
// ==============================================

// Person credits, search results and recommendations
// do not always contain country/runtime metadata.
//
// Retrieve details before accepting those titles
// when the user explicitly requested such filters.

async function verifyAdditionalFilters(item, filters) {
  if (!filters.country && !filters.minRuntime && !filters.maxRuntime) {
    return true;
  }

  let details;

  try {
    details = await cachedTmdb(`/${item.type}/${item.tmdbId}`, {
      language: DEFAULT_LANGUAGE,
    });
  } catch (error) {
    if (error?.response?.status === 404) {
      return false;
    }

    throw error;
  }

  if (!details || details.id !== item.tmdbId || details.adult === true) {
    return false;
  }

  // Country of origin, not filming location.
  if (filters.country) {
    const countries = Array.isArray(details.origin_country)
      ? details.origin_country
      : [];

    if (!countries.includes(filters.country)) {
      return false;
    }
  }

  if (filters.minRuntime || filters.maxRuntime) {
    const runtimeValues =
      item.type === "movie"
        ? [details.runtime]
        : Array.isArray(details.episode_run_time)
          ? details.episode_run_time
          : [];

    const runtimes = runtimeValues.filter(
      (value) =>
        typeof value === "number" && Number.isFinite(value) && value > 0,
    );

    if (!runtimes.length) {
      return false;
    }

    const matches = runtimes.every((runtime) => {
      if (filters.minRuntime && runtime < filters.minRuntime) {
        return false;
      }

      if (filters.maxRuntime && runtime > filters.maxRuntime) {
        return false;
      }

      return true;
    });

    if (!matches) return false;
  }

  return true;
}

// ==============================================
// BOUNDED CANDIDATE VERIFICATION
// ==============================================

async function verifyCandidates(items, plan, blockedTitles) {
  const allowedTypes = getMediaTypes(plan.type);

  const filtersByType = new Map(
    allowedTypes.map((type) => [type, buildValidatedFilters(plan, type)]),
  );

  const candidates = deduplicateResults(items).filter(
    (item) =>
      allowedTypes.includes(item.type) &&
      !blockedTitles.has(titleKey(item)) &&
      matchesBasicFilters(item, filtersByType.get(item.type)),
  );

  if (!plan.country && !plan.minRuntime && !plan.maxRuntime) {
    return candidates.slice(0, MAX_CANDIDATES);
  }

  // Limit extra metadata requests and process
  // them in small concurrent batches.

  const bounded = candidates.slice(0, MAX_DETAIL_CHECKS);

  const verified = [];

  for (let index = 0; index < bounded.length; index += DETAIL_CONCURRENCY) {
    const batch = bounded.slice(index, index + DETAIL_CONCURRENCY);

    const results = await Promise.all(
      batch.map(async (item) => {
        const valid = await verifyAdditionalFilters(
          item,
          filtersByType.get(item.type),
        );

        return valid ? item : null;
      }),
    );

    verified.push(...results.filter(Boolean));
  }

  return verified;
}

// ==============================================
// DISCOVER FILTERED CANDIDATES
// ==============================================

async function getDiscoveryCandidates(plan, keywordIds = []) {
  const types = getMediaTypes(plan.type);

  const sources = await Promise.all(
    types.map(async (type) => {
      const filters = buildValidatedFilters(plan, type);

      const data = await discoverContent({
        ...filters,
        keywordIds,
      });

      return data.results
        .filter((item) => matchesBasicFilters(item, filters))
        .slice(0, 12);
    }),
  );

  // Interleave movie and TV results to give
  // both media types representation.

  const results = [];

  const longest = Math.max(0, ...sources.map((source) => source.length));

  for (let index = 0; index < longest; index++) {
    for (const source of sources) {
      if (source[index]) {
        results.push(source[index]);
      }
    }
  }

  return deduplicateResults(results);
}

// ==============================================
// VERIFY AI TITLE HINTS
// ==============================================

async function getSuggestedTitleCandidates(plan, blockedTitles) {
  const allowedTypes = getMediaTypes(plan.type);

  const hints = plan.suggestedTitles
    .filter((item) => allowedTypes.includes(item.type))
    .slice(0, 5);

  const settled = await Promise.allSettled(
    hints.map((item) => resolveTitle(item.title, item.type, item.year)),
  );

  const resolved = settled
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value)
    .filter(Boolean);

  return verifyCandidates(resolved, plan, blockedTitles);
}

// ==============================================
// GENERAL / MOOD / PLOT DISCOVERY
// ==============================================

async function retrieveDiscovery(plan, blockedTitles) {
  const [ordinary, suggested, keywordIds] = await Promise.all([
    getDiscoveryCandidates(plan),

    getSuggestedTitleCandidates(plan, blockedTitles),

    resolveKeywords(plan.keywords),
  ]);

  const thematic = keywordIds.length
    ? await getDiscoveryCandidates(plan, keywordIds)
    : [];

  // Prioritize verified title hints and thematic
  // candidates before broad catalogue results.

  return {
    candidates: deduplicateResults([
      ...suggested,
      ...thematic.slice(0, 18),
      ...ordinary,
    ])
      .filter((item) => !blockedTitles.has(titleKey(item)))
      .slice(0, MAX_CANDIDATES),

    reference: null,

    message: null,
  };
}

// ==============================================
// ACTOR / DIRECTOR / WRITER DISCOVERY
// ==============================================

async function retrievePerson(plan, blockedTitles) {
  const person = await resolvePerson(plan.personName);

  const debug = process.env.NODE_ENV !== "production";

  if (debug) {
    console.log("[AI_SEARCH:RESOLVED_PERSON]", person);
  }

  if (!person) {
    return {
      candidates: [],
      reference: null,
      message:
        "I couldn't identify that person uniquely. Try including their full name.",
    };
  }

  const credits = await getPersonCredits(person.tmdbId, {
    type: plan.type,
    role: plan.personRole,
    sort: plan.sort,
  });

  const cast = Array.isArray(credits.cast) ? credits.cast : [];

  const crew = Array.isArray(credits.crew) ? credits.crew : [];

  const allCredits = plan.personRole === "cast" ? cast : crew;

  if (debug) {
    console.log("[AI_SEARCH:PERSON_CREDITS]", {
      cast: cast.length,
      crew: crew.length,
      selectedCredits: allCredits.length,
    });

    console.table(
      allCredits.slice(0, 10).map((item) => ({
        title: item.title,
        type: item.type,
        year: item.year,
        genreIds: item.genreIds?.join(","),
        rating: item.voteAverage,
      })),
    );
  }

  const candidates = await verifyCandidates(allCredits, plan, blockedTitles);

  if (debug) {
    console.log("[AI_SEARCH:VERIFIED_CANDIDATES]", {
      count: candidates.length,
      titles: candidates.map((item) => item.title),
    });
  }

  return {
    candidates,

    reference: {
      type: "person",
      tmdbId: person.tmdbId,
      name: person.name,
      role: plan.personRole,
    },

    message: null,
  };
}

// ==============================================
// SIMILAR TITLE DISCOVERY
// ==============================================

async function retrieveSimilar(plan, blockedTitles) {
  const reference = await resolveTitle(
    plan.referenceTitle,
    plan.referenceType,
    plan.referenceYear,
  );

  if (!reference || blockedTitles.has(titleKey(reference))) {
    return {
      candidates: [],
      reference: null,

      message:
        "I couldn't identify the reference title. Try including its release year.",
    };
  }

  const data = await cachedTmdb(
    `/${reference.type}/${reference.tmdbId}/recommendations`,
    {
      language: DEFAULT_LANGUAGE,
      page: 1,
    },
    15 * 60 * 1000,
  );

  const titles = (data?.results ?? [])
    .map((item) => normalizeTitle(item, reference.type))
    .filter(Boolean)
    .filter((item) => titleKey(item) !== titleKey(reference));

  const candidates = await verifyCandidates(titles, plan, blockedTitles);

  return {
    candidates,

    reference: {
      type: reference.type,
      tmdbId: reference.tmdbId,
      title: reference.title,
      year: reference.year,
    },

    message: null,
  };
}

// ==============================================
// CREATE SAFE RANKING INPUT
// ==============================================

function createRankingCandidate(item) {
  return {
    key: titleKey(item),

    type: item.type,
    title: item.title,
    year: item.year,

    overview: String(item.overview ?? "").slice(0, 500),

    rating: item.voteAverage,
    voteCount: item.voteCount,

    genres: item.genreIds,
    language: item.originalLanguage,

    character: item.character ?? null,
    job: item.job ?? null,

    creditRole: item.creditRole ?? null,
  };
}

// ==============================================
// RANKING VALIDATION
// ==============================================

function validateRanking(output, candidates, limit) {
  if (!output || !Array.isArray(output.recommendations)) {
    throw new AppError(502, "Invalid recommendation ranking.");
  }

  const allowed = new Set(candidates.map(titleKey));

  const seen = new Set();
  const selections = [];

  for (const item of output.recommendations) {
    if (
      !item ||
      typeof item.key !== "string" ||
      !allowed.has(item.key) ||
      seen.has(item.key) ||
      typeof item.reason !== "string" ||
      !item.reason.trim()
    ) {
      continue;
    }

    seen.add(item.key);

    selections.push({
      key: item.key,
      reason: item.reason.trim().slice(0, 300),
    });

    if (selections.length >= limit) {
      break;
    }
  }

  if (output.recommendations.length > 0 && selections.length === 0) {
    throw new AppError(502, "No valid recommendation ranking was returned.");
  }

  return selections;
}

// ==============================================
// RANK VERIFIED CANDIDATES WITH GROQ
// ==============================================

async function rankCandidates({
  request,
  plan,
  candidates,
  userId,
  reference,
}) {
  const config = getAIConfig();

  const metadata = candidates.map(createRankingCandidate);

  const cacheKey = hash([
    PIPELINE_VERSION,
    "ranking",
    userId,
    config.model,
    request,
    plan,
    reference,
    metadata,
  ]);

  const selections = await remember(
    `ai:ranking:${cacheKey}`,
    async () => {
      const output = await generateStructured({
        name: "triple_m_recommendation_ranking",

        schema: RANKING_SCHEMA,

        system: RANKING_PROMPT,

        maxTokens: 3500,

        input: {
          query: request.query,

          criteria: plan,

          reference,

          limit: request.limit,

          candidates: metadata,
        },
      });

      return validateRanking(output, candidates, request.limit);
    },
    config.cacheTtlMs,
  );

  const byKey = new Map(candidates.map((item) => [titleKey(item), item]));

  return selections
    .map((selection) => {
      const item = byKey.get(selection.key);

      if (!item) return null;

      return {
        ...item,
        reason: selection.reason,
      };
    })
    .filter(Boolean);
}

// ==============================================
// OPTIONAL EXPLICIT SORT ORDER
// ==============================================

function applyRequestedSort(items, sort) {
  if (sort === "vote_average.desc") {
    return [...items].sort(
      (a, b) => (b.voteAverage ?? -1) - (a.voteAverage ?? -1),
    );
  }

  if (sort.startsWith("release_date")) {
    const direction = sort.endsWith(".asc") ? 1 : -1;

    return [...items].sort((a, b) => {
      const aDate = a.releaseDate || a.firstAirDate;

      const bDate = b.releaseDate || b.firstAirDate;

      if (!aDate && !bDate) return 0;
      if (!aDate) return 1;
      if (!bDate) return -1;

      return aDate.localeCompare(bDate) * direction;
    });
  }

  // Preserve AI relevance order by default.
  return items;
}

// ==============================================
// MAIN SMART DISCOVERY PIPELINE
// ==============================================

async function searchWithAI(request, userId) {
  const plan = await interpretRequest(request, userId);

  if (process.env.NODE_ENV !== "production") {
    console.log("[AI_SEARCH:INTENT]", {
      mode: plan.mode,
      type: plan.type,
      personName: plan.personName,
      personRole: plan.personRole,
      movieGenreIds: plan.movieGenreIds,
      tvGenreIds: plan.tvGenreIds,
      yearFrom: plan.yearFrom,
      yearTo: plan.yearTo,
    });
  }

  if (plan.mode === "unsupported") {
    return createResponse({
      request,
      plan,

      status: "unsupported",

      message:
        "Try describing a movie, series, actor, genre or mood you'd like to explore.",
    });
  }

  const blockedTitles = await getBlockedTitleSet();

  let retrieved;

  switch (plan.mode) {
    case "person":
      retrieved = await retrievePerson(plan, blockedTitles);
      break;

    case "similar":
      retrieved = await retrieveSimilar(plan, blockedTitles);
      break;

    default:
      retrieved = await retrieveDiscovery(plan, blockedTitles);
  }

  if (retrieved.message) {
    return createResponse({
      request,
      plan,

      status: "needs_clarification",

      message: retrieved.message,
    });
  }

  const candidates = deduplicateResults(retrieved.candidates)
    .filter((item) => !blockedTitles.has(titleKey(item)))
    .slice(0, MAX_CANDIDATES);

  if (!candidates.length) {
    return createResponse({
      request,
      plan,

      reference: retrieved.reference,

      status: "no_matches",

      message:
        "No titles matched your request. Try changing your search criteria.",
    });
  }

  let results;
  let ranking = "ai";

  try {
    results = await rankCandidates({
      request,
      plan,
      candidates,
      userId,
      reference: retrieved.reference,
    });
  } catch (error) {
    // The retrieval succeeded but AI ranking failed.
    // Return clearly labelled catalogue suggestions.

    console.warn("[AI_SEARCH:RANKING_FALLBACK]", { name: error?.name });

    ranking = "fallback";

    results = candidates.slice(0, request.limit).map((item) => ({
      ...item,

      reason:
        "Catalogue candidate. AI relevance ranking is currently unavailable.",
    }));
  }

  // Refresh blocked-title restrictions before
  // returning results, including cached rankings.

  const latestBlocked = await getBlockedTitleSet();

  results = results.filter((item) => !latestBlocked.has(titleKey(item)));

  results = applyRequestedSort(results, plan.sort).slice(0, request.limit);

  return createResponse({
    request,
    plan,
    results,
    ranking,

    reference: retrieved.reference,

    status: results.length > 0 ? "ok" : "no_matches",

    message:
      results.length === 0
        ? "No sufficiently relevant titles were found. Try refining your request."
        : ranking === "fallback"
          ? "AI ranking is temporarily unavailable. These are unranked-by-AI catalogue suggestions."
          : "Here are recommendations based on your request.",
  });
}

module.exports = {
  searchWithAI,
};
