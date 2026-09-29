// src/controllers/paymentsController.js

const {
  Payment,
  Order,
} = require("../models");

const {
  PAYMENT_METHODS,
  PAYMENT_SUB_METHODS,
} = require("../enums");


/**
 * POST /api/payments
 *
 * Creates a PENDING payment attempt for the
 * authenticated user's own order.
 *
 * Amount is ALWAYS taken from the Order.
 */
async function createPayment(req, res, next) {
  try {
    const {
      order_id,
      payment_method,
      payment_sub_method,
    } = req.body;

    const customer_id = req.user?.id;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!order_id || !payment_method) {
      return res.status(400).json({
        success: false,
        message: "order_id and payment_method are required",
      });
    }

    if (!PAYMENT_METHODS.includes(payment_method)) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment method",
      });
    }

    if (
      payment_sub_method &&
      !PAYMENT_SUB_METHODS[payment_method]?.includes(
        payment_sub_method
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment sub method",
      });
    }

    const order = await Order.findOne({
      where: {
        id: order_id,
        customer_id,
      },
      attributes: [
        "id",
        "customer_id",
        "total_price",
        "status",
      ],
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    if (order.status !== "PENDING") {
      return res.status(400).json({
        success: false,
        message: `Payment cannot be created for an order with status ${order.status}`,
      });
    }

    const amount = Number(order.total_price);

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid order amount",
      });
    }

    const payment = await Payment.create({
      order_id: order.id,
      amount,
      currency: "INR",
      payment_method,
      payment_sub_method:
        payment_sub_method || null,
      status: "PENDING",
    });

    return res.status(201).json({
      success: true,
      message: "Payment created successfully",

      data: {
        payment_id: payment.id,
        order_id: payment.order_id,
        amount: payment.amount,
        currency: payment.currency,
        payment_status: payment.status,
      },
    });
  } catch (error) {
    console.error("Create Payment Error:", error);

    return next(error);
  }
}


/**
 * GET /api/payments/order/:order_id
 *
 * Returns payment attempts for the authenticated
 * customer's own order.
 */
async function getPaymentsByOrderId(req, res, next) {
  try {
    const { order_id } = req.params;

    const customer_id = req.user?.id;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const order = await Order.findOne({
      where: {
        id: order_id,
        customer_id,
      },
      attributes: ["id"],
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const payments = await Payment.findAll({
      where: {
        order_id: order.id,
      },

      attributes: [
        ["id", "payment_id"],
        "order_id",
        "amount",
        "currency",
        "payment_method",
        "payment_sub_method",
        "status",
        "gateway_order_id",
        "gateway_payment_id",
        "transaction_id",
        "failure_reason",
        "created_at",
        "updated_at",
      ],

      order: [
        ["id", "DESC"],
      ],
    });

    return res.json({
      success: true,
      data: payments,
    });
  } catch (error) {
    console.error("Get Payments Error:", error);

    return next(error);
  }
}


module.exports = {
  createPayment,
  getPaymentsByOrderId,
};