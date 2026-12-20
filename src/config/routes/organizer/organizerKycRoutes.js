const express = require("express");
const router = express.Router();

const auth = require("../../../middleware/requireAuth");
const rateLimits = require("../../../middleware/rateLimits");

const organizerKycController = require("../../controllers/organizerKycController");

// Lightweight organizer application (JSON only, no document uploads).
router.post(
  "/kyc",
  auth,
  rateLimits.kycSubmit,
  organizerKycController.submitKYC
);

// Get current organizer application status
router.get(
  "/kyc/status",
  auth,
  organizerKycController.getKYCStatus
);

module.exports = router;
