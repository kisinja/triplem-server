const express = require("express");
const admin = require("../controllers/admin.controller");
const promoterAdmin = require("../controllers/admin.promoter.controller");
const appRelease = require("../controllers/app-release.controller");

const router = express.Router();

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

router.get("/stats", asyncHandler(admin.getStats));

router.get("/users", asyncHandler(admin.listUsers));
router.get("/users/:id", asyncHandler(admin.getUser));
router.patch("/users/:id", asyncHandler(admin.updateUser));
router.post("/users/:id/subscription", asyncHandler(admin.updateSubscription));
router.post("/users/:id/send-reset", asyncHandler(admin.sendUserReset));
// Send an email to a registered user.
router.post("/users/:id/send-email", asyncHandler(admin.sendUserEmail));

// Retrieve the user's email history.
router.get("/users/:id/emails", asyncHandler(admin.getUserEmails));
router.delete("/users/:id", asyncHandler(admin.deleteUser));

router.get("/payments", asyncHandler(admin.listPayments));
router.get("/payments/:id", asyncHandler(admin.getPayment));
router.post("/payments/:id/reconcile", asyncHandler(admin.reconcilePayment));
router.post("/payments/:id/refund", asyncHandler(admin.refundPayment));

router.get("/messages", asyncHandler(admin.listMessages));
router.patch("/messages/:id", asyncHandler(admin.updateMessage));
router.post("/messages/:id/reply", asyncHandler(admin.replyToMessage));

router.get("/audit-logs", asyncHandler(admin.listAuditLogs));

router.get("/blocked-titles", asyncHandler(admin.listBlockedTitles));
router.post("/blocked-titles", asyncHandler(admin.createBlockedTitle));
router.delete("/blocked-titles/:id", asyncHandler(admin.deleteBlockedTitle));

// Promoters
router.post("/promoters", asyncHandler(promoterAdmin.createPromoter));
router.get("/promoters", asyncHandler(promoterAdmin.listPromoters));
router.get("/promoters/:id", asyncHandler(promoterAdmin.getPromoter));
router.patch("/promoters/:id", asyncHandler(promoterAdmin.updatePromoter));
router.get(
  "/promoters/:id/referrals",
  asyncHandler(promoterAdmin.listPromoterReferrals),
);
router.get(
  "/promoters/:id/commissions",
  asyncHandler(promoterAdmin.listPromoterCommissions),
);
router.post(
  "/promoters/:id/payouts",
  asyncHandler(promoterAdmin.recordPromoterPayout),
);

// ==========================================
// APPLICATION RELEASE MANAGEMENT
// ==========================================

router.get("/app-releases", asyncHandler(appRelease.listReleases));

router.get("/app-releases/:id", asyncHandler(appRelease.getRelease));

router.post("/app-releases", asyncHandler(appRelease.createRelease));

router.patch("/app-releases/:id", asyncHandler(appRelease.updateRelease));

router.post(
  "/app-releases/:id/publish",
  asyncHandler(appRelease.publishRelease),
);

router.post(
  "/app-releases/:id/archive",
  asyncHandler(appRelease.archiveRelease),
);

router.delete("/app-releases/:id", asyncHandler(appRelease.deleteRelease));

module.exports = router;
