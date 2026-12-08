const { getImageUrl } = require("../services/tmdb.service");

// ==============================================
// HELPERS
// ==============================================

function isValidId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function normalizeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeText(value) {
  return typeof value === "string" ? value : null;
}

function normalizeDate(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function getYear(date) {
  return typeof date === "string" && /^\d{4}/.test(date)
    ? date.slice(0, 4)
    : null;
}

function normalizeGenreIds(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return [...new Set(value.filter(isValidId))];
}

// ==============================================
// MOVIE NORMALIZATION
// ==============================================

function normalizeMovie(item) {
  if (
    !item ||
    !isValidId(item.id) ||
    item.adult === true ||
    typeof item.title !== "string" ||
    !item.title.trim()
  ) {
    return null;
  }

  const releaseDate = normalizeDate(item.release_date);

  return {
    type: "movie",
    tmdbId: item.id,

    title: item.title,
    originalTitle: normalizeText(item.original_title),

    releaseDate,
    year: getYear(releaseDate),

    overview: normalizeText(item.overview),

    poster: getImageUrl(item.poster_path, "w500"),
    backdrop: getImageUrl(item.backdrop_path, "w1280"),

    voteAverage: normalizeNumber(item.vote_average),
    voteCount: normalizeNumber(item.vote_count),
    popularity: normalizeNumber(item.popularity),

    originalLanguage: normalizeText(item.original_language),
    genreIds: normalizeGenreIds(item.genre_ids),
  };
}

// ==============================================
// TV SHOW NORMALIZATION
// ==============================================

function normalizeTv(item) {
  if (
    !item ||
    !isValidId(item.id) ||
    item.adult === true ||
    typeof item.name !== "string" ||
    !item.name.trim()
  ) {
    return null;
  }

  const firstAirDate = normalizeDate(item.first_air_date);

  return {
    type: "tv",
    tmdbId: item.id,

    title: item.name,
    originalTitle: normalizeText(item.original_name),

    firstAirDate,
    year: getYear(firstAirDate),

    overview: normalizeText(item.overview),

    poster: getImageUrl(item.poster_path, "w500"),
    backdrop: getImageUrl(item.backdrop_path, "w1280"),

    voteAverage: normalizeNumber(item.vote_average),
    voteCount: normalizeNumber(item.vote_count),
    popularity: normalizeNumber(item.popularity),

    originalLanguage: normalizeText(item.original_language),
    genreIds: normalizeGenreIds(item.genre_ids),

    originCountries: Array.isArray(item.origin_country)
      ? item.origin_country
      : [],
  };
}

// ==============================================
// GENERIC TITLE NORMALIZATION
// ==============================================

function normalizeTitle(item, type = item?.media_type) {
  if (type === "movie") {
    return normalizeMovie(item);
  }

  if (type === "tv") {
    return normalizeTv(item);
  }

  return null;
}

// ==============================================
// PERSON NORMALIZATION
// ==============================================

function normalizePerson(item) {
  if (
    !item ||
    !isValidId(item.id) ||
    item.adult === true ||
    typeof item.name !== "string" ||
    !item.name.trim()
  ) {
    return null;
  }

  const knownFor = Array.isArray(item.known_for)
    ? item.known_for.map((title) => normalizeTitle(title)).filter(Boolean)
    : [];

  return {
    type: "person",
    tmdbId: item.id,

    name: item.name,
    originalName: normalizeText(item.original_name),

    knownForDepartment: normalizeText(item.known_for_department),

    profile: getImageUrl(item.profile_path, "w185"),
    popularity: normalizeNumber(item.popularity),

    knownFor,
  };
}

// ==============================================
// DUPLICATE REMOVAL
// ==============================================

function deduplicateResults(items = []) {
  const seen = new Set();

  return items.filter((item) => {
    if (!item) {
      return false;
    }

    const key = `${item.type}:${item.tmdbId}`;

    if (seen.has(key)) {
      return false;
    }

    seen.add(key);

    return true;
  });
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  normalizeMovie,
  normalizeTv,
  normalizeTitle,
  normalizePerson,
  deduplicateResults,
};
