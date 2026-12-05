const axios = require("axios");
const { AppError } = require("../middleware/error-handler");
const {
  isTitleBlocked,
  getBlockedTitleSet,
} = require("../utils/blocked-titles");

const isId = (v) => /^\d+$/.test(String(v));

const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_IMG = "https://image.tmdb.org/t/p";

function getTrailerKey(videos = []) {
  if (!Array.isArray(videos)) return null;

  // Prefer official YouTube Trailer
  const trailer =
    videos.find(
      (v) =>
        v.site === "YouTube" && v.type === "Trailer" && v.official === true,
    ) ||
    videos.find((v) => v.site === "YouTube" && v.type === "Trailer") ||
    videos.find((v) => v.site === "YouTube");

  return trailer?.key || null;
}

async function buildTitleExtras(data, type) {
  const blocked = await getBlockedTitleSet();

  // ============================================
  // CAST MEMBERS
  // ============================================

  const cast = Array.isArray(data.credits?.cast)
    ? data.credits.cast
        .filter((person) => person.id && person.name)
        .slice(0, 15)
        .map((person) => ({
          id: person.id,

          name: person.name,

          character: person.character || "",

          profile: person.profile_path
            ? `${TMDB_IMG}/w185${person.profile_path}`
            : null,
        }))
    : [];

  // ============================================
  // RELATED TITLES
  // ============================================

  const results = Array.isArray(data.recommendations?.results)
    ? data.recommendations.results
    : [];

  const seen = new Set();

  const recommendations = results
    .filter((item) => {
      if (
        !item.id ||
        item.id === data.id ||
        item.adult === true ||
        !item.poster_path ||
        (item.media_type && item.media_type !== type) ||
        blocked.has(`${type}:${Number(item.id)}`)
      ) {
        return false;
      }

      const title = type === "movie" ? item.title : item.name;

      if (!title || seen.has(item.id)) {
        return false;
      }

      seen.add(item.id);

      return true;
    })
    .slice(0, 12)
    .map((item) => {
      const date = type === "movie" ? item.release_date : item.first_air_date;

      return {
        type,

        tmdbId: item.id,

        title: type === "movie" ? item.title : item.name,

        overview: item.overview || null,

        year: date ? date.slice(0, 4) : null,

        voteAverage: item.vote_average ?? null,

        poster: item.poster_path ? `${TMDB_IMG}/w500${item.poster_path}` : null,

        backdrop: item.backdrop_path
          ? `${TMDB_IMG}/w1280${item.backdrop_path}`
          : null,
      };
    });

  return {
    cast,
    recommendations,
  };
}

/**
 * GET /api/movie/:tmdbId
 */
const getMovieDetails = async (req, res, next) => {
  try {
    const { tmdbId } = req.params;

    if (!isId(tmdbId)) throw new AppError(400, "tmdbId must be a number.");
    if (await isTitleBlocked("movie", tmdbId)) {
      throw new AppError(404, "This title is not available.");
    }

    const { data } = await axios.get(`${TMDB_BASE}/movie/${tmdbId}`, {
      params: {
        api_key: process.env.TMDB_API_KEY,
        language: "en-US",
        append_to_response: "videos,credits,recommendations",
      },
    });

    const trailerKey = getTrailerKey(data.videos?.results);

    const extras = await buildTitleExtras(data, "movie");

    res.json({
      success: true,
      type: "movie",
      tmdbId: data.id,
      title: data.title,
      originalTitle: data.original_title,
      overview: data.overview,
      releaseDate: data.release_date || null,
      year: data.release_date ? data.release_date.slice(0, 4) : null,
      runtime: data.runtime,
      voteAverage: data.vote_average,
      voteCount: data.vote_count,
      popularity: data.popularity,
      genres: data.genres?.map((g) => g.name) || [],
      poster: data.poster_path ? `${TMDB_IMG}/w500${data.poster_path}` : null,
      backdrop: data.backdrop_path
        ? `${TMDB_IMG}/w1280${data.backdrop_path}`
        : null,
      trailerKey,
      ...extras,
    });
  } catch (err) {
    if (err.response?.status === 404) {
      return next(new AppError(404, "Movie not found"));
    }
    next(err);
  }
};

/**
 * GET /api/tv/:tmdbId
 */
const getTvDetails = async (req, res, next) => {
  try {
    const { tmdbId } = req.params;

    if (!isId(tmdbId)) throw new AppError(400, "tmdbId must be a number.");
    if (await isTitleBlocked("tv", tmdbId)) {
      throw new AppError(404, "This title is not available.");
    }

    const { data } = await axios.get(`${TMDB_BASE}/tv/${tmdbId}`, {
      params: {
        api_key: process.env.TMDB_API_KEY,
        language: "en-US",
        append_to_response: "videos,credits,recommendations",
      },
    });

    const trailerKey = getTrailerKey(data.videos?.results);

    const extras = await buildTitleExtras(data, "tv");

    res.json({
      success: true,
      type: "tv",
      tmdbId: data.id,
      title: data.name,
      originalTitle: data.original_name,
      overview: data.overview,
      firstAirDate: data.first_air_date || null,
      year: data.first_air_date ? data.first_air_date.slice(0, 4) : null,
      numberOfSeasons: data.number_of_seasons,
      numberOfEpisodes: data.number_of_episodes,
      voteAverage: data.vote_average,
      voteCount: data.vote_count,
      popularity: data.popularity,
      genres: data.genres?.map((g) => g.name) || [],
      poster: data.poster_path ? `${TMDB_IMG}/w500${data.poster_path}` : null,
      backdrop: data.backdrop_path
        ? `${TMDB_IMG}/w1280${data.backdrop_path}`
        : null,
      trailerKey,
      ...extras,
    });
  } catch (err) {
    if (err.response?.status === 404) {
      return next(new AppError(404, "TV show not found"));
    }
    next(err);
  }
};

module.exports = { getMovieDetails, getTvDetails };
