const { AppError } = require("../middleware/error-handler");

const { tmdbGet, getImageUrl, DEFAULT_LANGUAGE } = require("./tmdb.service");

const { remember } = require("../utils/search-cache");

const {
  normalizeTitle,
  normalizePerson,
  deduplicateResults,
} = require("../utils/normalize-catalogue");

const { getBlockedTitleSet } = require("../utils/blocked-titles");

const { MAX_PAGE } = require("../validators/people.validator");

// ==============================================
// CACHE CONFIGURATION
// ==============================================

const PERSON_CACHE_TTL = 60 * 60 * 1000;
const CREDITS_CACHE_TTL = 60 * 60 * 1000;
const POPULAR_CACHE_TTL = 5 * 60 * 1000;

// ==============================================
// HELPERS
// ==============================================

function cleanText(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function uniqueStrings(values) {
  return [...new Set(values.map(cleanText).filter(Boolean))];
}

function normalizeNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function isBlockedTitle(item, blockedTitles) {
  return blockedTitles.has(`${item.type}:${item.tmdbId}`);
}

// ==============================================
// SAFE TMDB REQUEST
// ==============================================

async function fetchPeopleData(path, params = {}) {
  try {
    return await tmdbGet(path, params);
  } catch (error) {
    if (error?.response?.status === 404) {
      throw new AppError(404, "Person not found.");
    }

    if (
      error?.response?.status === 429 ||
      error?.response?.status >= 500 ||
      error?.code === "ECONNABORTED" ||
      error?.code === "ETIMEDOUT"
    ) {
      throw new AppError(503, "People discovery is temporarily unavailable.");
    }

    // Avoid exposing upstream request details
    // or the TMDB API key to clients.
    throw new AppError(502, "Unable to retrieve people information.");
  }
}

// ==============================================
// FETCH RAW PERSON DETAILS
// ==============================================

async function fetchPersonDetails(personId) {
  const cacheKey = JSON.stringify([
    "tmdb",
    "person",
    personId,
    DEFAULT_LANGUAGE,
  ]);

  const data = await remember(
    cacheKey,
    () =>
      fetchPeopleData(`/person/${personId}`, {
        language: DEFAULT_LANGUAGE,
      }),
    PERSON_CACHE_TTL,
  );

  if (
    !data ||
    data.adult === true ||
    data.id !== personId ||
    !cleanText(data.name)
  ) {
    throw new AppError(404, "Person not found.");
  }

  return data;
}

// ==============================================
// NORMALIZE PERSON DETAILS
// ==============================================

function normalizePersonDetails(data) {
  return {
    type: "person",

    tmdbId: data.id,

    name: cleanText(data.name),

    biography: cleanText(data.biography),

    birthday: cleanText(data.birthday),
    deathday: cleanText(data.deathday),

    placeOfBirth: cleanText(data.place_of_birth),

    knownForDepartment: cleanText(data.known_for_department),

    profile: getImageUrl(data.profile_path, "w500"),

    popularity: normalizeNumber(data.popularity),

    alsoKnownAs: Array.isArray(data.also_known_as)
      ? uniqueStrings(data.also_known_as)
      : [],

    imdbId: cleanText(data.imdb_id),
  };
}

// ==============================================
// GET PERSON PROFILE
// ==============================================

async function getPersonDetails(personId) {
  const data = await fetchPersonDetails(personId);

  return normalizePersonDetails(data);
}

// ==============================================
// FETCH COMBINED MOVIE AND TV CREDITS
// ==============================================

async function fetchCombinedCredits(personId) {
  const cacheKey = JSON.stringify([
    "tmdb",
    "person",
    personId,
    "combined-credits",
    DEFAULT_LANGUAGE,
  ]);

  return remember(
    cacheKey,
    () =>
      fetchPeopleData(`/person/${personId}/combined_credits`, {
        language: DEFAULT_LANGUAGE,
      }),
    CREDITS_CACHE_TTL,
  );
}

// ==============================================
// SORT CREDITS
// ==============================================

function sortCredits(items, sort) {
  return [...items].sort((a, b) => {
    if (sort.startsWith("release_date")) {
      const aDate = a.releaseDate || a.firstAirDate;

      const bDate = b.releaseDate || b.firstAirDate;

      if (!aDate && !bDate) return 0;
      if (!aDate) return 1;
      if (!bDate) return -1;

      const direction = sort.endsWith(".asc") ? 1 : -1;

      return aDate.localeCompare(bDate) * direction;
    }

    const field = sort.startsWith("vote_average")
      ? "voteAverage"
      : "popularity";

    return (b[field] ?? -1) - (a[field] ?? -1);
  });
}

// ==============================================
// CAST CREDIT NORMALIZATION
// ==============================================

function normalizeCastCredits(rawCredits, type, blockedTitles) {
  const titles = new Map();

  for (const credit of rawCredits) {
    const item = normalizeTitle(credit);

    if (!item) continue;

    if (type !== "all" && item.type !== type) {
      continue;
    }

    if (isBlockedTitle(item, blockedTitles)) {
      continue;
    }

    const key = `${item.type}:${item.tmdbId}`;

    const character = cleanText(credit.character);

    const episodeCount =
      Number.isSafeInteger(credit.episode_count) && credit.episode_count >= 0
        ? credit.episode_count
        : null;

    if (!titles.has(key)) {
      titles.set(key, {
        ...item,

        creditRole: "cast",

        character: null,
        characters: [],

        episodeCount: null,
      });
    }

    const existing = titles.get(key);

    if (character && !existing.characters.includes(character)) {
      existing.characters.push(character);
    }

    // Keep the highest reported episode count.
    // Do not sum overlapping appearance credits.
    if (episodeCount !== null) {
      existing.episodeCount = Math.max(
        existing.episodeCount ?? 0,
        episodeCount,
      );
    }
  }

  return [...titles.values()].map((item) => ({
    ...item,

    character: item.characters.length ? item.characters.join(" / ") : null,
  }));
}

// ==============================================
// CREW ROLE MATCHING
// ==============================================

function matchesCrewRole(credit, role) {
  const job = (cleanText(credit.job) || "").toLowerCase();

  const department = (cleanText(credit.department) || "").toLowerCase();

  if (role === "director") {
    return job === "director";
  }

  if (role === "writer") {
    return (
      department === "writing" ||
      job === "writer" ||
      job === "screenplay" ||
      job === "story" ||
      job === "teleplay"
    );
  }

  return true;
}

// ==============================================
// CREW CREDIT NORMALIZATION
// ==============================================

function normalizeCrewCredits(rawCredits, type, role, blockedTitles) {
  const titles = new Map();

  for (const credit of rawCredits) {
    if (!matchesCrewRole(credit, role)) {
      continue;
    }

    const item = normalizeTitle(credit);

    if (!item) continue;

    if (type !== "all" && item.type !== type) {
      continue;
    }

    if (isBlockedTitle(item, blockedTitles)) {
      continue;
    }

    const key = `${item.type}:${item.tmdbId}`;

    const job = cleanText(credit.job);
    const department = cleanText(credit.department);

    if (!titles.has(key)) {
      titles.set(key, {
        ...item,

        creditRole: "crew",

        job: null,
        jobs: [],
        departments: [],
        roles: [],
      });
    }

    const existing = titles.get(key);

    if (job && !existing.jobs.includes(job)) {
      existing.jobs.push(job);
    }

    if (department && !existing.departments.includes(department)) {
      existing.departments.push(department);
    }

    const alreadyExists = existing.roles.some(
      (entry) => entry.job === job && entry.department === department,
    );

    if (!alreadyExists && (job || department)) {
      existing.roles.push({
        job,
        department,
      });
    }
  }

  return [...titles.values()].map((item) => ({
    ...item,

    job: item.jobs.length ? item.jobs.join(" / ") : null,
  }));
}

// ==============================================
// GET PERSON FILMOGRAPHY
// ==============================================

async function getPersonCredits(personId, filters = {}) {
  const { type = "all", role = "all", sort = "popularity.desc" } = filters;

  // Verify that the person exists and is allowed.
  const person = await fetchPersonDetails(personId);

  const [data, blockedTitles] = await Promise.all([
    fetchCombinedCredits(personId),
    getBlockedTitleSet(),
  ]);

  const rawCast = Array.isArray(data?.cast) ? data.cast : [];

  const rawCrew = Array.isArray(data?.crew) ? data.crew : [];

  const includeCast = role === "all" || role === "cast";

  const includeCrew =
    role === "all" ||
    role === "crew" ||
    role === "director" ||
    role === "writer";

  const cast = includeCast
    ? sortCredits(normalizeCastCredits(rawCast, type, blockedTitles), sort)
    : [];

  const crew = includeCrew
    ? sortCredits(
        normalizeCrewCredits(rawCrew, type, role, blockedTitles),
        sort,
      )
    : [];

  // A title can appear in both cast and crew
  // when the person performed multiple roles.
  const uniqueTitles = deduplicateResults([...cast, ...crew]);

  return {
    person: {
      tmdbId: person.id,
      name: person.name,
    },

    cast,
    crew,

    counts: {
      cast: cast.length,
      crew: crew.length,

      total: uniqueTitles.length,

      movies: uniqueTitles.filter((item) => item.type === "movie").length,

      tv: uniqueTitles.filter((item) => item.type === "tv").length,
    },
  };
}

// ==============================================
// POPULAR PEOPLE
// ==============================================

async function getPopularPeople(page = 1) {
  const cacheKey = JSON.stringify([
    "tmdb",
    "person",
    "popular",
    page,
    DEFAULT_LANGUAGE,
  ]);

  const [data, blockedTitles] = await Promise.all([
    remember(
      cacheKey,
      () =>
        fetchPeopleData("/person/popular", {
          language: DEFAULT_LANGUAGE,
          page,
        }),
      POPULAR_CACHE_TTL,
    ),

    getBlockedTitleSet(),
  ]);

  const rawResults = Array.isArray(data?.results) ? data.results : [];

  const results = deduplicateResults(
    rawResults.map(normalizePerson).filter(Boolean),
  ).map((person) => ({
    ...person,

    knownFor: person.knownFor.filter(
      (item) => !isBlockedTitle(item, blockedTitles),
    ),
  }));

  const totalPages = Number.isInteger(data?.total_pages)
    ? Math.min(Math.max(data.total_pages, 0), MAX_PAGE)
    : 0;

  return {
    results,

    pagination: {
      page,
      totalPages,

      upstreamTotalResults: Number.isInteger(data?.total_results)
        ? Math.max(data.total_results, 0)
        : 0,

      hasNextPage: page < totalPages,
    },
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  getPersonDetails,
  getPersonCredits,
  getPopularPeople,
};
