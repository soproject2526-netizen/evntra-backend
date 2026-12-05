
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

const requireAuth = require('../../middleware/requireAuth');
const adminOnly = require('../../middleware/adminOnly');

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

module.exports = router;
