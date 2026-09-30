// src/routes/orderRoutes.js

const express = require("express");

const router = express.Router();

const orderController = require("../controllers/orderController");

const authMiddleware = require(
  "../../middleware/authMiddleware"
);


/*
 * Create order
 */
router.post(
  "/",
  authMiddleware,
  orderController.createOrder
);


/*
 * Get orders
 *
 * NOTE:
 * This should eventually be restricted to admin/authorized
 * staff. Authentication alone is not sufficient for an
 * administrative order listing.
 */
router.get(
  "/",
  authMiddleware,
  orderController.getAllOrders
);


/*
 * Get logged-in customer's bookings
 */
router.get(
  "/bookings",
  authMiddleware,
  orderController.getUserBookings
);

router.get(
  "/bookings/:orderId",
  authMiddleware,
  orderController.getUserBookingById
);

module.exports = router;