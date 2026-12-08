const { AppError } = require("../middleware/error-handler");

const { tmdbGet, DEFAULT_LANGUAGE } = require("./tmdb.service");

const { remember } = require("../utils/search-cache");

const {
  normalizeTitle,
  deduplicateResults,
} = require("../utils/normalize-catalogue");

const { getBlockedTitleSet } = require("../utils/blocked-titles");

const { MAX_PAGE } = require("../validators/discovery.validator");

// ==============================================
// CONFIGURATION
// ==============================================

const GENRE_CACHE_TTL = 24 * 60 * 60 * 1000;
const LANGUAGE_CACHE_TTL = 24 * 60 * 60 * 1000;
const DISCOVERY_CACHE_TTL = 5 * 60 * 1000;

const MEDIA_TYPES = ["movie", "tv"];

// ==============================================
// GENRES
// ==============================================

async function fetchGenreList(type) {
  if (!MEDIA_TYPES.includes(type)) {
    throw new AppError(400, "Invalid media type.");
  }

  const key = JSON.stringify(["tmdb", "genres", type, DEFAULT_LANGUAGE]);

  const data = await remember(
    key,
    () =>
      tmdbGet(`/genre/${type}/list`, {
        language: DEFAULT_LANGUAGE,
      }),
    GENRE_CACHE_TTL,
  );

  const genres = Array.isArray(data?.genres) ? data.genres : [];

  return genres
    .filter(
      (genre) =>
        Number.isSafeInteger(genre.id) &&
        genre.id > 0 &&
        typeof genre.name === "string",
    )
    .map((genre) => ({
      id: genre.id,
      name: genre.name,
    }));
}

// ==============================================
// GET AVAILABLE GENRES
// ==============================================

async function getGenres(type = "all") {
  const types = type === "all" ? MEDIA_TYPES : [type];

  const sources = await Promise.all(
    types.map(async (mediaType) => ({
      type: mediaType,
      genres: await fetchGenreList(mediaType),
    })),
  );

  const genreMap = new Map();

  for (const source of sources) {
    for (const genre of source.genres) {
      const existing = genreMap.get(genre.id);

      if (existing) {
        existing.mediaTypes.push(source.type);
      } else {
        genreMap.set(genre.id, {
          id: genre.id,
          name: genre.name,
          mediaTypes: [source.type],
        });
      }
    }
  }

  return [...genreMap.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ==============================================
// LANGUAGES
// ==============================================

async function getLanguages() {
  const data = await remember(
    "tmdb:configuration:languages",
    () => tmdbGet("/configuration/languages"),
    LANGUAGE_CACHE_TTL,
  );

  if (!Array.isArray(data)) {
    return [];
  }

  return data
    .filter(
      (item) =>
        typeof item.iso_639_1 === "string" && /^[a-z]{2}$/.test(item.iso_639_1),
    )
    .map((item) => ({
      code: item.iso_639_1,

      name: item.english_name || item.name || item.iso_639_1,

      nativeName: item.name || null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ==============================================
// SORT MAPPING
// ==============================================

function resolveSort(type, sort) {
  if (sort === "release_date.desc") {
    return type === "movie"
      ? "primary_release_date.desc"
      : "first_air_date.desc";
  }

  if (sort === "release_date.asc") {
    return type === "movie" ? "primary_release_date.asc" : "first_air_date.asc";
  }

  return sort;
}

// ==============================================
// BUILD TMDB DISCOVERY PARAMS
// ==============================================

function buildDiscoveryParams(type, filters, genreIds = []) {
  const params = {
    language: DEFAULT_LANGUAGE,

    include_adult: false,

    page: filters.page,

    sort_by: resolveSort(type, filters.sort),
  };

  // Movie-specific configuration.
  if (type === "movie") {
    params.include_video = false;
  }

  // ============================================
  // GENRES
  // ============================================

  if (genreIds.length > 0) {
    params.with_genres = genreIds.join(
      filters.genreMatch === "all" ? "," : "|",
    );
  }

  // ============================================
  // RELEASE YEAR
  // ============================================

  const dateField =
    type === "movie" ? "primary_release_date" : "first_air_date";

  if (filters.yearFrom !== null) {
    params[`${dateField}.gte`] = `${filters.yearFrom}-01-01`;
  }

  if (filters.yearTo !== null) {
    params[`${dateField}.lte`] = `${filters.yearTo}-12-31`;
  }

  // ============================================
  // RATINGS
  // ============================================

  if (filters.minRating > 0) {
    params["vote_average.gte"] = filters.minRating;
  }

  if (filters.minVotes > 0) {
    params["vote_count.gte"] = filters.minVotes;
  }

  // ============================================
  // LANGUAGE
  // ============================================

  if (filters.language) {
    params.with_original_language = filters.language;
  }

  // ============================================
  // COUNTRY OF ORIGIN
  // ============================================

  if (filters.country) {
    params.with_origin_country = filters.country;
  }

  // ============================================
  // RUNTIME
  // ============================================

  if (filters.minRuntime !== null) {
    params["with_runtime.gte"] = filters.minRuntime;
  }

  if (filters.maxRuntime !== null) {
    params["with_runtime.lte"] = filters.maxRuntime;
  }

  // ============================================
  // INTERNAL AI KEYWORD FILTER
  // ============================================

  if (Array.isArray(filters.keywordIds) && filters.keywordIds.length > 0) {
    const keywordIds = [
      ...new Set(
        filters.keywordIds.filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    ].slice(0, 3);

    if (keywordIds.length > 0) {
      // Match any of the related keywords.
      params.with_keywords = keywordIds.join("|");
    }
  }

  return params;
}

// ==============================================
// PAGINATION
// ==============================================

function createPagination(data, page) {
  const totalPages = Number.isInteger(data?.total_pages)
    ? Math.min(Math.max(data.total_pages, 0), MAX_PAGE)
    : 0;

  return {
    page,

    totalPages,

    upstreamTotalResults: Number.isInteger(data?.total_results)
      ? Math.max(data.total_results, 0)
      : 0,

    hasNextPage: page < totalPages,
  };
}

// ==============================================
// GENRE COMPATIBILITY
// ==============================================

async function resolveDiscoverySources(filters) {
  const types = filters.type === "all" ? MEDIA_TYPES : [filters.type];

  if (!filters.genres.length) {
    return types.map((type) => ({
      type,
      genres: [],
    }));
  }

  const sources = await Promise.all(
    types.map(async (type) => ({
      type,
      availableGenres: await fetchGenreList(type),
    })),
  );

  const availableIds = new Set(
    sources.flatMap((source) =>
      source.availableGenres.map((genre) => genre.id),
    ),
  );

  const invalidGenres = filters.genres.filter((id) => !availableIds.has(id));

  if (invalidGenres.length) {
    throw new AppError(
      400,
      `Unsupported genre IDs: ${invalidGenres.join(", ")}.`,
    );
  }

  return sources
    .map((source) => {
      const supportedIds = new Set(
        source.availableGenres.map((genre) => genre.id),
      );

      const genres = filters.genres.filter((id) => supportedIds.has(id));

      // If every selected genre must match,
      // skip incompatible media types.
      if (
        filters.genreMatch === "all" &&
        genres.length !== filters.genres.length
      ) {
        return null;
      }

      // Never turn an incompatible genre
      // selection into an unfiltered request.
      if (!genres.length) {
        return null;
      }

      return {
        type: source.type,
        genres,
      };
    })
    .filter(Boolean);
}

// ==============================================
// DISCOVER SINGLE MEDIA TYPE
// ==============================================

async function discoverSource(source, filters) {
  const params = buildDiscoveryParams(source.type, filters, source.genres);

  const cacheKey = JSON.stringify(["tmdb", "discover", source.type, params]);

  const data = await remember(
    cacheKey,
    () => tmdbGet(`/discover/${source.type}`, params),
    DISCOVERY_CACHE_TTL,
  );

  const results = Array.isArray(data?.results) ? data.results : [];

  return {
    type: source.type,

    results: results
      .map((item) => normalizeTitle(item, source.type))
      .filter(Boolean),

    pagination: createPagination(data, filters.page),
  };
}

// ==============================================
// SORT COMBINED RESULTS
// ==============================================

function getReleaseDate(item) {
  return item.releaseDate || item.firstAirDate || null;
}

function sortResults(results, sort) {
  const ascending = sort.endsWith(".asc");
  const direction = ascending ? 1 : -1;

  const sorted = [...results];

  sorted.sort((a, b) => {
    if (sort.startsWith("release_date")) {
      const aDate = getReleaseDate(a);
      const bDate = getReleaseDate(b);

      // Unknown dates always appear last.
      if (!aDate && !bDate) return 0;
      if (!aDate) return 1;
      if (!bDate) return -1;

      return aDate.localeCompare(bDate) * direction;
    }

    const field = sort.startsWith("vote_average")
      ? "voteAverage"
      : "popularity";

    const aValue = a[field];
    const bValue = b[field];

    if (aValue === null && bValue === null) {
      return 0;
    }

    if (aValue === null) return 1;
    if (bValue === null) return -1;

    return (aValue - bValue) * direction;
  });

  return sorted;
}

// ==============================================
// MAIN DISCOVERY SERVICE
// ==============================================

async function discoverContent(filters) {
  const sources = await resolveDiscoverySources(filters);

  const [sourceResults, blockedTitles] = await Promise.all([
    Promise.all(sources.map((source) => discoverSource(source, filters))),

    getBlockedTitleSet(),
  ]);

  // Normalize, deduplicate and remove
  // blocked titles.
  const results = deduplicateResults(
    sourceResults.flatMap((source) => source.results),
  ).filter((item) => !blockedTitles.has(`${item.type}:${item.tmdbId}`));

  const sortedResults = sortResults(results, filters.sort);

  const totalPages = Math.max(
    0,
    ...sourceResults.map((source) => source.pagination.totalPages),
  );

  return {
    results: sortedResults,

    pagination: {
      page: filters.page,

      totalPages,

      hasNextPage: sourceResults.some(
        (source) => source.pagination.hasNextPage,
      ),

      sources: Object.fromEntries(
        sourceResults.map((source) => [source.type, source.pagination]),
      ),
    },
  };
}

// ==============================================
// AVAILABLE COUNTRIES
// ==============================================

async function getCountries() {
  const data = await remember(
    "tmdb:configuration:countries:en-US",
    () =>
      tmdbGet("/configuration/countries", {
        language: DEFAULT_LANGUAGE,
      }),
    24 * 60 * 60 * 1000,
  );

  if (!Array.isArray(data)) {
    return [];
  }

  return data
    .filter(
      (item) =>
        typeof item?.iso_3166_1 === "string" &&
        /^[A-Z]{2}$/.test(item.iso_3166_1),
    )
    .map((item) => ({
      code: item.iso_3166_1,

      name: item.english_name || item.native_name || item.iso_3166_1,

      nativeName: item.native_name || null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  getGenres,
  getLanguages,
  getCountries,
  discoverContent,
  buildDiscoveryParams,
};
