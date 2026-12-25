const express = require("express");
const router = express.Router();

const organizerDashboardController = require("../../controllers/organizerDashboardController");
const requireAuth = require("../../../middleware/requireAuth");
const organizerOnly = require("../../../middleware/organizerOnly");
const rateLimits = require("../../../middleware/rateLimits");
const { idempotency } = require("../../../middleware/idempotency");

// All Organizer Dashboard routes require authentication
// and the current database role must be organizer.
router.use(requireAuth);
router.use(organizerOnly);

// Dashboard overview
router.get(
  "/overview",
  organizerDashboardController.getDashboardOverview
);

// Organizer events
router.get(
  "/events",
  organizerDashboardController.getOrganizerEvents
);

// Update pricing for an organizer's event
router.patch(
  "/events/:eventId/pricing",
  rateLimits.interaction,
  organizerDashboardController.updateEventPricing
);

// All organizer bookings
router.get(
  "/bookings",
  organizerDashboardController.getOrganizerBookings
);

// Bookings for a particular event
router.get(
  "/event/:eventId/bookings",
  organizerDashboardController.getEventBookings
);

// Organizer revenue and wallet
router.get(
  "/revenue",
  organizerDashboardController.getOrganizerRevenue
);

// Withdrawal summary
router.get(
  "/withdrawals/summary",
  organizerDashboardController.getWithdrawalsSummary
);

// Withdrawal history
router.get(
  "/withdrawals",
  organizerDashboardController.getWithdrawals
);

// Create withdrawal request
router.post(
  "/withdrawals",
  rateLimits.withdrawal,
  idempotency,
  organizerDashboardController.createWithdrawal
);

module.exports = router;