const { AppError } = require("../middleware/error-handler");

// ==============================================
// CONFIGURATION
// ==============================================

const DISCOVERY_TYPES = ["all", "movie", "tv"];

const DISCOVERY_SORTS = [
  "popularity.desc",
  "popularity.asc",
  "vote_average.desc",
  "vote_average.asc",
  "release_date.desc",
  "release_date.asc",
];

const MAX_PAGE = 500;
const MAX_GENRES = 10;

// ==============================================
// HELPERS
// ==============================================

function parseEnum(value, name, allowed, fallback) {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new AppError(400, `${name} must be one of: ${allowed.join(", ")}.`);
  }

  return value;
}

function parseInteger(value, name, min, max, fallback = null) {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new AppError(400, `${name} must be an integer.`);
  }

  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw new AppError(400, `${name} must be between ${min} and ${max}.`);
  }

  return number;
}

function parseDecimal(value, name, min, max, fallback = null) {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value)) {
    throw new AppError(400, `${name} must be a valid number.`);
  }

  const number = Number(value);

  if (!Number.isFinite(number) || number < min || number > max) {
    throw new AppError(400, `${name} must be between ${min} and ${max}.`);
  }

  return number;
}

// ==============================================
// CONTENT TYPE
// ==============================================

function validateDiscoveryType(value) {
  return parseEnum(value, "type", DISCOVERY_TYPES, "all");
}

// ==============================================
// GENRES
// ==============================================

function parseGenres(value) {
  if (value === undefined || value === "") {
    return [];
  }

  if (typeof value !== "string" || !/^\d+(,\d+)*$/.test(value)) {
    throw new AppError(400, "genres must contain comma-separated genre IDs.");
  }

  const genres = [...new Set(value.split(",").map(Number))];

  if (genres.length > MAX_GENRES) {
    throw new AppError(400, `A maximum of ${MAX_GENRES} genres is allowed.`);
  }

  if (genres.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
    throw new AppError(400, "Invalid genre ID.");
  }

  return genres.sort((a, b) => a - b);
}

// ==============================================
// ORIGINAL LANGUAGE
// ==============================================

function parseLanguage(value) {
  if (value === undefined || value === "") {
    return null;
  }

  if (typeof value !== "string" || !/^[a-zA-Z]{2}$/.test(value)) {
    throw new AppError(400, "language must be a two-letter language code.");
  }

  return value.toLowerCase();
}

// ==============================================
// RELEASE YEAR
// ==============================================

function parseYearRange(params) {
  const minYear = 1870;
  const maxYear = new Date().getUTCFullYear() + 5;

  const year = parseInteger(params.year, "year", minYear, maxYear);

  let yearFrom = parseInteger(params.yearFrom, "yearFrom", minYear, maxYear);

  let yearTo = parseInteger(params.yearTo, "yearTo", minYear, maxYear);

  if (year !== null) {
    if (yearFrom !== null || yearTo !== null) {
      throw new AppError(400, "Use either year or yearFrom/yearTo.");
    }

    yearFrom = year;
    yearTo = year;
  }

  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    throw new AppError(400, "yearFrom cannot be greater than yearTo.");
  }

  return {
    year,
    yearFrom,
    yearTo,
  };
}

function parseCountry(value) {
  if (value === undefined || value === "") {
    return null;
  }

  if (typeof value !== "string" || !/^[a-zA-Z]{2}$/.test(value)) {
    throw new AppError(400, "country must be a two-letter country code.");
  }

  return value.toUpperCase();
}

// ==============================================
// MAIN VALIDATOR
// ==============================================

function validateDiscoveryParams(params) {
  const type = validateDiscoveryType(params.type);

  const genres = parseGenres(params.genres);

  const genreMatch = parseEnum(
    params.genreMatch,
    "genreMatch",
    ["any", "all"],
    "any",
  );

  const sort = parseEnum(
    params.sort,
    "sort",
    DISCOVERY_SORTS,
    "popularity.desc",
  );

  const page = parseInteger(params.page, "page", 1, MAX_PAGE, 1);

  const minRating = parseDecimal(params.minRating, "minRating", 0, 10, 0);

  const minVotes = parseInteger(
    params.minVotes,
    "minVotes",
    0,
    1000000,
    sort.startsWith("vote_average") ? 50 : 0,
  );

  const minRuntime = parseInteger(params.minRuntime, "minRuntime", 1, 1440);

  const maxRuntime = parseInteger(params.maxRuntime, "maxRuntime", 1, 1440);

  if (minRuntime !== null && maxRuntime !== null && minRuntime > maxRuntime) {
    throw new AppError(400, "minRuntime cannot be greater than maxRuntime.");
  }

  const language = parseLanguage(params.language);
  const country = parseCountry(params.country);

  const yearRange = parseYearRange(params);

  return {
    type,
    genres,
    genreMatch,

    ...yearRange,

    minRating,
    minVotes,

    minRuntime,
    maxRuntime,

    language,
    country,
    sort,
    page,
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  validateDiscoveryParams,
  validateDiscoveryType,

  DISCOVERY_TYPES,
  DISCOVERY_SORTS,
  MAX_PAGE,
};
