const {
  getGenres: fetchGenres,
  getLanguages: fetchLanguages,
  getCountries: fetchCountries,
  discoverContent,
} = require("../services/discovery.service");

const {
  validateDiscoveryParams,
  validateDiscoveryType,
} = require("../validators/discovery.validator");

// ==============================================
// GET AVAILABLE GENRES
// ==============================================

// GET /api/genres
// GET /api/genres?type=movie
// GET /api/genres?type=tv

const getGenres = async (req, res, next) => {
  try {
    const type = validateDiscoveryType(req.query.type);

    const genres = await fetchGenres(type);

    return res.json({
      success: true,

      type,

      count: genres.length,
      genres,
    });
  } catch (error) {
    next(error);
  }
};

// ==============================================
// GET AVAILABLE LANGUAGES
// ==============================================

// GET /api/discover/languages

const getLanguages = async (req, res, next) => {
  try {
    const languages = await fetchLanguages();

    return res.json({
      success: true,

      count: languages.length,
      languages,
    });
  } catch (error) {
    next(error);
  }
};

// ==============================================
// DISCOVER CONTENT
// ==============================================

// GET /api/discover
// GET /api/discover?type=movie&genres=28,53

const discover = async (req, res, next) => {
  try {
    const filters = validateDiscoveryParams(req.query);

    const { results, pagination } = await discoverContent(filters);

    return res.json({
      success: true,

      type: filters.type,

      filters,

      count: results.length,
      results,

      pagination,
    });
  } catch (error) {
    next(error);
  }
};

const getCountries = async (req, res, next) => {
  try {
    const countries = await fetchCountries();

    return res.json({
      success: true,
      count: countries.length,
      countries,
    });
  } catch (error) {
    next(error);
  }
};

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  getGenres,
  getLanguages,
  getCountries,
  discover,
};
