// src/routes/sandboxRoutes.js

const express = require("express");

const router = express.Router();

const sandboxController = require(
  "../controllers/sandboxPaymentController"
);

const authMiddleware = require(
  "../../middleware/authMiddleware"
);


/*
 * Development/testing only.
 */
router.post(
  "/create",
  authMiddleware,
  sandboxController.createSandboxPayment
);


/*
 * Development/testing only.
 */
router.put(
  "/:payment_id/confirm",
  authMiddleware,
  sandboxController.confirmSandboxPayment
);


module.exports = router;