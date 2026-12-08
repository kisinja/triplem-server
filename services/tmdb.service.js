const axios = require("axios");
const { remember } = require("../utils/search-cache");
const { AppError } = require("../middleware/error-handler");

// ==============================================
// CONFIGURATION
// ==============================================

const TMDB_BASE_URL = "https://api.themoviedb.org/3";
const TMDB_IMAGE_BASE_URL = "https://image.tmdb.org/t/p";

const TMDB_TIMEOUT_MS = 12000;
const DEFAULT_LANGUAGE = "en-US";

const client = axios.create({
  baseURL: TMDB_BASE_URL,
  timeout: TMDB_TIMEOUT_MS,
  headers: {
    Accept: "application/json",
  },
});

// ==============================================
// CENTRALIZED TMDB REQUEST
// ==============================================

async function tmdbGet(path, params = {}) {
  const apiKey = process.env.TMDB_API_KEY?.trim();

  if (!apiKey) {
    throw new Error("TMDB_API_KEY is not configured.");
  }

  // Only allow relative TMDB API endpoint paths.
  if (
    typeof path !== "string" ||
    !/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/.test(path)
  ) {
    throw new Error("Invalid TMDB endpoint path.");
  }

  const { data } = await client.get(path, {
    params: {
      ...params,
      api_key: apiKey,
    },
  });

  return data;
}

// ==============================================
// IMAGE URL BUILDER
// ==============================================

function getImageUrl(path, size = "w500") {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//")
  ) {
    return null;
  }

  return `${TMDB_IMAGE_BASE_URL}/${size}${path}`;
}

// ==============================================
// SEARCH
// ==============================================

async function searchTmdb(
  type,
  query,
  { page = 1, language = DEFAULT_LANGUAGE } = {},
) {
  const allowedTypes = ["movie", "tv", "person"];

  if (!allowedTypes.includes(type)) {
    throw new AppError(400, "Invalid TMDB search type.");
  }

  const params = {
    query,
    page,
    language,
    include_adult: false,
  };

  const cacheKey = JSON.stringify([
    "tmdb",
    "search",
    type,
    query,
    page,
    language,
  ]);

  return remember(
    cacheKey,
    () => tmdbGet(`/search/${type}`, params),
    60 * 1000,
  );
}

// ==============================================
// SEARCH HELPERS
// ==============================================

function searchMovies(query, options = {}) {
  return searchTmdb("movie", query, options);
}

function searchTv(query, options = {}) {
  return searchTmdb("tv", query, options);
}

function searchPeople(query, options = {}) {
  return searchTmdb("person", query, options);
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  TMDB_BASE_URL,
  TMDB_IMAGE_BASE_URL,
  DEFAULT_LANGUAGE,

  tmdbGet,
  getImageUrl,

  searchTmdb,
  searchMovies,
  searchTv,
  searchPeople,
};
