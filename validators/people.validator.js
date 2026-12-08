const { AppError } = require("../middleware/error-handler");

// ==============================================
// CONFIGURATION
// ==============================================

const CREDIT_TYPES = ["all", "movie", "tv"];

const CREDIT_ROLES = [
  "all",
  "cast",
  "crew",
  "director",
  "writer",
];

const CREDIT_SORTS = [
  "popularity.desc",
  "vote_average.desc",
  "release_date.desc",
  "release_date.asc",
];

const MAX_PAGE = 500;

// ==============================================
// HELPERS
// ==============================================

function parseEnum(value, name, allowed, fallback) {
  if (value === undefined) {
    return fallback;
  }

  if (
    typeof value !== "string" ||
    !allowed.includes(value)
  ) {
    throw new AppError(
      400,
      `${name} must be one of: ${allowed.join(", ")}.`,
    );
  }

  return value;
}

// ==============================================
// PERSON ID
// ==============================================

function validatePersonId(value) {
  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value)
  ) {
    throw new AppError(400, "Invalid person ID.");
  }

  const id = Number(value);

  if (
    !Number.isSafeInteger(id) ||
    id <= 0 ||
    id > 2147483647
  ) {
    throw new AppError(400, "Invalid person ID.");
  }

  return id;
}

// ==============================================
// POPULAR PEOPLE PAGINATION
// ==============================================

function validatePopularPeopleParams(params) {
  const value = params.page ?? "1";

  if (
    typeof value !== "string" ||
    !/^\d+$/.test(value)
  ) {
    throw new AppError(
      400,
      "page must be a positive integer.",
    );
  }

  const page = Number(value);

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    page > MAX_PAGE
  ) {
    throw new AppError(
      400,
      `page must be between 1 and ${MAX_PAGE}.`,
    );
  }

  return { page };
}

// ==============================================
// FILMOGRAPHY FILTERS
// ==============================================

function validateCreditsParams(params) {
  const type = parseEnum(
    params.type,
    "type",
    CREDIT_TYPES,
    "all",
  );

  const role = parseEnum(
    params.role,
    "role",
    CREDIT_ROLES,
    "all",
  );

  const sort = parseEnum(
    params.sort,
    "sort",
    CREDIT_SORTS,
    "popularity.desc",
  );

  return {
    type,
    role,
    sort,
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  validatePersonId,
  validatePopularPeopleParams,
  validateCreditsParams,
  CREDIT_TYPES,
  CREDIT_ROLES,
  CREDIT_SORTS,
  MAX_PAGE,
};