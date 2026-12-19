// src/routes/paymentsRoutes.js

const express = require("express");

const router = express.Router();

const paymentController = require(
  "../controllers/paymentsController"
);

const authMiddleware = require(
  "../../middleware/authMiddleware"
);


/*
 * Create an Eventra payment attempt.
 */
router.post(
  "/",
  authMiddleware,
  paymentController.createPayment
);


/*
 * Create a Razorpay Order for an existing
 * Eventra payment attempt.
 */
router.post(
  "/razorpay/order",
  authMiddleware,
  paymentController.createRazorpayPaymentOrder
);


/*
 * Verify a Razorpay Checkout payment.
 */
router.post(
  "/razorpay/verify",
  authMiddleware,
  paymentController.verifyRazorpayPayment
);

/*
 * Mark a pending payment attempt as failed after
 * a client-side checkout failure.
 */
router.post(
  "/:payment_id/fail",
  authMiddleware,
  paymentController.markPaymentFailed
);


/*
 * Get payment attempts for the authenticated
 * user's order.
 */
router.get(
  "/order/:order_id",
  authMiddleware,
  paymentController.getPaymentsByOrderId
);


module.exports = router;