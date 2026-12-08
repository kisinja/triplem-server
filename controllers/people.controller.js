const {
  getPersonDetails: fetchPersonDetails,
  getPersonCredits: fetchPersonCredits,
  getPopularPeople: fetchPopularPeople,
} = require("../services/people.service");

const {
  validatePersonId,
  validatePopularPeopleParams,
  validateCreditsParams,
} = require("../validators/people.validator");

// ==============================================
// GET PERSON DETAILS
// ==============================================

// GET /api/people/:id

const getPersonDetails = async (req, res, next) => {
  try {
    const personId = validatePersonId(req.params.id);

    const person = await fetchPersonDetails(personId);

    return res.json({
      success: true,
      person,
    });
  } catch (error) {
    next(error);
  }
};

// ==============================================
// GET PERSON CREDITS
// ==============================================

// GET /api/people/:id/credits

const getPersonCredits = async (req, res, next) => {
  try {
    const personId = validatePersonId(req.params.id);

    const filters = validateCreditsParams(req.query);

    const credits = await fetchPersonCredits(personId, filters);

    return res.json({
      success: true,

      filters,

      ...credits,
    });
  } catch (error) {
    next(error);
  }
};

// ==============================================
// GET POPULAR PEOPLE
// ==============================================

// GET /api/people/popular?page=1

const getPopularPeople = async (req, res, next) => {
  try {
    const { page } = validatePopularPeopleParams(req.query);

    const { results, pagination } = await fetchPopularPeople(page);

    return res.json({
      success: true,

      count: results.length,

      results,
      pagination,
    });
  } catch (error) {
    next(error);
  }
};

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  getPersonDetails,
  getPersonCredits,
  getPopularPeople,
};
