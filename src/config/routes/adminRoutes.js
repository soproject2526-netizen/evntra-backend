
const express = require('express');
const rateLimit = require('express-rate-limit');

const router = express.Router();

const {
  adminLogin
} = require('../controllers/adminAuthController');
const {
  getDashboardStats,
} = require('../controllers/adminDashboardController');
const {
  getOrganizers,
  getOrganizerDetails,
} = require("../controllers/adminOrganizerController");
const {
  getKycDocuments,
  approveKyc,
  rejectKyc,
} = require("../controllers/adminKycController");
const {
  getEvents,
  getEventDetails,
  updateEventStatus,
} = require("../controllers/adminEventController");
const {
  getBookings,
  getBookingDetails,
} = require("../controllers/adminBookingController");
const {
  getUsers,
  getUserDetails,
} = require("../controllers/adminUserController");

const requireAuth = require('../../middleware/requireAuth');
const adminOnly = require('../../middleware/adminOnly');
const rateLimits = require('../../middleware/rateLimits');

// Separate rate limit for Admin login attempts.
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many login attempts. Please try again later.'
  }
});

// PUBLIC ROUTE
// This must be registered before requireAuth and adminOnly.
router.post('/login', adminLoginLimiter, adminLogin);

// PROTECTED ROUTES
// Every route registered below requires a valid Admin session.
router.use(requireAuth);
router.use(adminOnly);
router.use(rateLimits.admin);
router.get("/organizers", getOrganizers);
router.get("/organizers/:id", getOrganizerDetails);

// Organizer KYC review
router.get(
  "/organizers/:id/kyc/documents",
  getKycDocuments
);

router.patch(
  "/organizers/:id/kyc/approve",
  approveKyc
);

router.patch(
  "/organizers/:id/kyc/reject",
  rejectKyc
);

// Check the currently authenticated Admin.
router.get('/me', (req, res) => {
  return res.status(200).json({
    success: true,
    admin: {
      id: req.user.id,
      full_name: req.user.full_name,
      email: req.user.email,
      role: req.user.role
    }
  });
});

router.get('/dashboard/stats', getDashboardStats);
// ============================================================
// ADMIN EVENT MANAGEMENT
// ============================================================

// Get all events with pagination and filters.
router.get("/events", getEvents);

// Get individual event details.
router.get("/events/:id", getEventDetails);

// ============================================================
// ADMIN BOOKING MANAGEMENT
// ============================================================

// Get bookings with pagination and optional filters.
router.get("/bookings", getBookings);

// Get details of one booking.
router.get("/bookings/:id", getBookingDetails);

// ============================================================
// ADMIN USER MANAGEMENT
// ============================================================

// Get users with pagination, search, and filters.
router.get("/users", getUsers);

// Get individual user details.
router.get("/users/:id", getUserDetails);

// Update event status.
router.patch("/events/:id/status", updateEventStatus);

module.exports = router;
