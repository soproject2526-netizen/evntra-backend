// src/routes/paymentsRoutes.js

const express = require("express");

const router = express.Router();

const paymentController = require(
  "../controllers/paymentsController"
);

const authMiddleware = require(
  "../../middleware/authMiddleware"
);
const rateLimits = require("../../middleware/rateLimits");
const { idempotency } = require("../../middleware/idempotency");


/*
 * Razorpay webhook receiver.
 * Public endpoint authenticated by HMAC signature over the raw request body.
 * Must be registered before any authenticated payment routes.
 */
router.post(
  "/razorpay/webhook",
  rateLimits.webhook,
  paymentController.razorpayWebhook
);


/*
 * Create an Eventra payment attempt.
 */
router.post(
  "/",
  authMiddleware,
  rateLimits.payment,
  idempotency,
  paymentController.createPayment
);


/*
 * Create a Razorpay Order for an existing
 * Eventra payment attempt.
 */
router.post(
  "/razorpay/order",
  authMiddleware,
  rateLimits.payment,
  paymentController.createRazorpayPaymentOrder
);


/*
 * Verify a Razorpay Checkout payment.
 */
router.post(
  "/razorpay/verify",
  authMiddleware,
  rateLimits.payment,
  paymentController.verifyRazorpayPayment
);

/*
 * Mark a pending payment attempt as failed after
 * a client-side checkout failure.
 */
router.post(
  "/:payment_id/fail",
  authMiddleware,
  rateLimits.payment,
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