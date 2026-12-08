const {
  searchMovies: fetchMovies,
  searchTv: fetchTv,
  searchPeople: fetchPeople,
} = require("../services/tmdb.service");

const {
  normalizeMovie,
  normalizeTv,
  normalizePerson,
  deduplicateResults,
} = require("../utils/normalize-catalogue");

const {
  validateSearchParams,
  MAX_PAGE,
} = require("../validators/search.validator");

const { getBlockedTitleSet } = require("../utils/blocked-titles");

// ==============================================
// SEARCH SOURCES
// ==============================================

const SEARCH_SOURCES = {
  movie: {
    fetch: fetchMovies,
    normalize: normalizeMovie,
  },

  tv: {
    fetch: fetchTv,
    normalize: normalizeTv,
  },

  person: {
    fetch: fetchPeople,
    normalize: normalizePerson,
  },
};

// ==============================================
// PAGINATION HELPERS
// ==============================================

function getPagination(data, requestedPage) {
  const totalPages = Number.isInteger(data?.total_pages)
    ? Math.min(Math.max(data.total_pages, 0), MAX_PAGE)
    : 0;

  return {
    page: requestedPage,
    totalPages,

    // Upstream count before blocked-title filtering.
    upstreamTotalResults: Number.isInteger(data?.total_results)
      ? Math.max(data.total_results, 0)
      : 0,

    hasNextPage: requestedPage < totalPages,
  };
}

// ==============================================
// BLOCKED TITLE FILTERING
// ==============================================

function isAllowedTitle(item, blockedTitles) {
  if (!item) {
    return false;
  }

  return !blockedTitles.has(`${item.type}:${item.tmdbId}`);
}

function filterBlockedResults(items, blockedTitles) {
  return items
    .filter(Boolean)
    .map((item) => {
      if (item.type === "person") {
        // Prevent blocked titles from appearing
        // inside a person's known-for results.
        return {
          ...item,
          knownFor: (item.knownFor || []).filter((title) =>
            isAllowedTitle(title, blockedTitles),
          ),
        };
      }

      return isAllowedTitle(item, blockedTitles) ? item : null;
    })
    .filter(Boolean);
}

// ==============================================
// FETCH AND NORMALIZE A SEARCH SOURCE
// ==============================================

async function fetchSearchSource(type, query, page) {
  const source = SEARCH_SOURCES[type];

  const data = await source.fetch(query, { page });

  const rawResults = Array.isArray(data?.results) ? data.results : [];

  const results = rawResults
    .map((item) => source.normalize(item))
    .filter(Boolean);

  return {
    type,
    results,
    pagination: getPagination(data, page),
  };
}

// ==============================================
// DETERMINE SEARCH TYPES
// ==============================================

function getRequestedSources(type, includePeople) {
  if (type !== "all") {
    return [type];
  }

  return includePeople ? ["movie", "tv", "person"] : ["movie", "tv"];
}

// ==============================================
// EXECUTE SEARCH
// ==============================================

async function executeSearch(req, res, forcedType = null) {
  const { query, type, limit, page, includePeople } = validateSearchParams(
    req.query,
    forcedType,
  );

  const requestedSources = getRequestedSources(type, includePeople);

  // Fetch independent TMDB endpoints concurrently.
  const [sources, blockedTitles] = await Promise.all([
    Promise.all(
      requestedSources.map((sourceType) =>
        fetchSearchSource(sourceType, query, page),
      ),
    ),

    getBlockedTitleSet(),
  ]);

  // ============================================
  // FILTER RESULTS
  // ============================================

  const filteredSources = sources.map((source) => ({
    ...source,

    results: deduplicateResults(
      filterBlockedResults(source.results, blockedTitles),
    ).slice(0, limit),
  }));

  // ============================================
  // COMBINE RESULTS
  // ============================================

  let results = [];
  let people = [];

  for (const source of filteredSources) {
    if (source.type === "person") {
      people = source.results;

      // Explicit people search.
      if (type === "person") {
        results.push(...source.results);
      }

      continue;
    }

    results.push(...source.results);
  }

  results = deduplicateResults(results);

  // Preserve popularity sorting on the existing
  // unified endpoint and TMDB ordering on the
  // dedicated movie/TV endpoints.
  if (!forcedType && type !== "person") {
    results.sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
  }

  // ============================================
  // PAGINATION
  // ============================================

  const sourcePagination = Object.fromEntries(
    sources.map((source) => [source.type, source.pagination]),
  );

  const totalPages = Math.max(
    0,
    ...sources.map((source) => source.pagination.totalPages),
  );

  const pagination = {
    page,
    totalPages,

    hasNextPage: sources.some((source) => source.pagination.hasNextPage),

    sources: sourcePagination,
  };

  // ============================================
  // RESPONSE
  // ============================================

  const response = {
    success: true,

    query,
    type,
    count: results.length,

    results,
    pagination,
  };

  // Keep people separate from legacy movie/TV
  // results to avoid breaking existing clients.
  if (type === "all" && includePeople) {
    response.people = people;
    response.peopleCount = people.length;
  }

  return res.json(response);
}

// ==============================================
// UNIFIED SEARCH
// ==============================================

const search = async (req, res, next) => {
  try {
    await executeSearch(req, res);
  } catch (error) {
    next(error);
  }
};

// ==============================================
// MOVIES ONLY
// ==============================================

const searchMovies = async (req, res, next) => {
  try {
    await executeSearch(req, res, "movie");
  } catch (error) {
    next(error);
  }
};

// ==============================================
// TV SHOWS ONLY
// ==============================================

const searchTv = async (req, res, next) => {
  try {
    await executeSearch(req, res, "tv");
  } catch (error) {
    next(error);
  }
};

// ==============================================
// PEOPLE ONLY
// ==============================================

const searchPeople = async (req, res, next) => {
  try {
    await executeSearch(req, res, "person");
  } catch (error) {
    next(error);
  }
};

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  search,
  searchMovies,
  searchTv,
  searchPeople,
};
