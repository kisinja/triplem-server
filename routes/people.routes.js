const express = require("express");

const { requireAuth, requireSubscription } = require("../middleware/auth");

const {
  getPersonDetails,
  getPersonCredits,
  getPopularPeople,
} = require("../controllers/people.controller");

const router = express.Router();

// ==============================================
// POPULAR PEOPLE
// ==============================================

router.get("/popular", requireAuth, requireSubscription, getPopularPeople);

// ==============================================
// PERSON FILMOGRAPHY
// ==============================================

router.get("/:id/credits", requireAuth, requireSubscription, getPersonCredits);

// ==============================================
// PERSON DETAILS
// ==============================================

router.get("/:id", requireAuth, requireSubscription, getPersonDetails);

module.exports = router;
