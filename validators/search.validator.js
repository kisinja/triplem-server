const { AppError } = require("../middleware/error-handler");

// ==============================================
// CONFIGURATION
// ==============================================

const SEARCH_TYPES = ["all", "movie", "tv", "person"];

const MAX_QUERY_LENGTH = 150;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;
const MAX_PAGE = 500;

// ==============================================
// STRING VALIDATION
// ==============================================

function parseQuery(value) {
  if (typeof value !== "string") {
    throw new AppError(400, 'Missing or invalid query parameter "q".');
  }

  const query = value.trim().replace(/\s+/g, " ");

  if (!query) {
    throw new AppError(400, "Search query cannot be empty.");
  }

  if (query.length > MAX_QUERY_LENGTH) {
    throw new AppError(
      400,
      `Search query cannot exceed ${MAX_QUERY_LENGTH} characters.`,
    );
  }

  return query;
}

// ==============================================
// SEARCH TYPE VALIDATION
// ==============================================

function parseType(value) {
  if (value === undefined) {
    return "all";
  }

  if (typeof value !== "string") {
    throw new AppError(400, "Invalid search type.");
  }

  const type = value.trim().toLowerCase();

  if (!SEARCH_TYPES.includes(type)) {
    throw new AppError(400, "Search type must be all, movie, tv or person.");
  }

  return type;
}

// ==============================================
// INTEGER VALIDATION
// ==============================================

function parsePositiveInteger(value, name, fallback) {
  if (value === undefined) {
    return fallback;
  }

  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new AppError(400, `${name} must be a positive integer.`);
  }

  const number = Number(value);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new AppError(400, `${name} must be a positive integer.`);
  }

  return number;
}

// ==============================================
// OPTIONAL BOOLEAN
// ==============================================

function parseBoolean(value, name) {
  if (value === undefined || value === "false" || value === "0") {
    return false;
  }

  if (value === "true" || value === "1") {
    return true;
  }

  throw new AppError(400, `${name} must be true or false.`);
}

// ==============================================
// MAIN VALIDATOR
// ==============================================

function validateSearchParams(params, forcedType = null) {
  const query = parseQuery(params.q ?? params.query);
  const type = forcedType ?? parseType(params.type);

  const limit = Math.min(
    parsePositiveInteger(params.limit, "limit", DEFAULT_LIMIT),
    MAX_LIMIT,
  );

  const page = parsePositiveInteger(params.page, "page", 1);

  if (page > MAX_PAGE) {
    throw new AppError(400, `page cannot exceed ${MAX_PAGE}.`);
  }

  const includePeople = parseBoolean(params.includePeople, "includePeople");

  if (includePeople && type !== "all") {
    throw new AppError(400, 'includePeople is only supported with type="all".');
  }

  return {
    query,
    type,
    limit,
    page,
    includePeople,
  };
}

module.exports = {
  validateSearchParams,
  SEARCH_TYPES,
  MAX_QUERY_LENGTH,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  MAX_PAGE,
};
