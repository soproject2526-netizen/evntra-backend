// src/routes/paymentsRoutes.js
const express = require("express");
const router = express.Router();
const paymentController = require("../controllers/paymentsController");
const authMiddleware = require("../../middleware/authMiddleware");


/*
 * Create a payment attempt
 */
router.post(
  "/",
  authMiddleware,
  paymentController.createPayment
);


/*
 * Get payment attempts for the authenticated user's order
 */
router.get(
  "/order/:order_id",
  authMiddleware,
  paymentController.getPaymentsByOrderId
);


module.exports = router;