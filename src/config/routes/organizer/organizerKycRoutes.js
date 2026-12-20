
const express = require("express");
const router = express.Router();

const auth = require("../../../middleware/requireAuth");
const uploadKycFiles = require("../../../middleware/kycUpload");
const rateLimits = require("../../../middleware/rateLimits");

const organizerKycController = require("../../controllers/organizerKycController");

// Organizer authentication happens before file upload.
router.post(
  "/kyc",
  auth,
  rateLimits.kycSubmit,
  uploadKycFiles,
  organizerKycController.submitKYC
);

// Get current organizer KYC status
router.get(
  "/kyc/status",
  auth,
  organizerKycController.getKYCStatus
);

module.exports = router;
