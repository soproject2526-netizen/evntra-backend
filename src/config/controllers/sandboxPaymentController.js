// src/controllers/sandboxPaymentController.js

const {
  Payment,
  Order,
  sequelize,
} = require("../models");

const {
  notifyPaymentSuccess,
  notifyPaymentFailed,
} = require("../../services/paymentNotificationService");


/**
 * POST /api/sandbox-payments/create
 *
 * Development/testing only.
 *
 * Creates a payment for the authenticated user's
 * own PENDING order.
 */
async function createSandboxPayment(req, res, next) {
  try {
    if (process.env.NODE_ENV === "production") {
      return res.status(403).json({ success: false, message: "Forbidden" });
    }

    const {
      order_id,
      payment_method = "SANDBOX",
      payment_sub_method = null,
    } = req.body || {};

    const customer_id = req.user?.id;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const parsedOrderId = Number(order_id);
    if (!Number.isSafeInteger(parsedOrderId) || parsedOrderId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Valid order_id is required",
      });
    }

    const order = await Order.findOne({
      where: {
        id: parsedOrderId,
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
        message: `Order is already ${order.status}`,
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
      payment_method: "SANDBOX",
      payment_sub_method,
      status: "PENDING",
    });

    return res.status(201).json({
      success: true,
      message: "Sandbox payment created successfully",

      data: {
        payment_id: payment.id,
        order_id: payment.order_id,
        amount: payment.amount,
        currency: payment.currency,
        payment_status: payment.status,
      },
    });
  } catch (error) {
    console.error("Create Sandbox Payment Error:", error?.name || "Error");

    return next(error);
  }
}


/**
 * PUT /api/sandbox-payments/:payment_id/confirm
 *
 * Development/testing only.
 *
 * This simulates the result of a trusted payment gateway.
 *
 * SUCCESS:
 * Payment -> SUCCESS
 * Order -> PAID
 * Notification -> BOOKING_CONFIRMED
 *
 * FAILED:
 * Payment -> FAILED
 * Order -> FAILED
 */
async function confirmSandboxPayment(req, res, next) {
  if (process.env.NODE_ENV === "production") {
    return res.status(403).json({ success: false, message: "Forbidden" });
  }

  const transaction = await sequelize.transaction();

  try {
    const payment_id = Number(req.params.payment_id);

    if (!Number.isSafeInteger(payment_id) || payment_id <= 0) {
      await transaction.rollback();
      return res.status(400).json({ success: false, message: "Invalid payment_id" });
    }

    const {
      success = true,
      transaction_id = null,
    } = req.body || {};

    if (typeof success !== "boolean") {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: "success must be a boolean",
      });
    }

    const customer_id = req.user?.id;

    if (!customer_id) {
      await transaction.rollback();

      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const payment = await Payment.findOne({
      where: {
        id: payment_id,
      },

      include: [
        {
          model: Order,
          as: "order",
          where: {
            customer_id,
          },
          attributes: [
            "id",
            "event_id",
            "customer_id",
            "status",
            "total_price",
          ],
        },
      ],

      transaction,

      lock: transaction.LOCK.UPDATE,
    });

    if (!payment) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    const order = payment.order;

    /*
     * Idempotency:
     *
     * If the payment was already completed, do not
     * process it again.
     */
    if (payment.status === "SUCCESS") {
      await transaction.rollback();

      return res.json({
        success: true,
        message: "Payment was already successfully processed",

        data: {
          payment_id: payment.id,
          order_id: order.id,
          payment_status: payment.status,
          order_status: order.status,
        },
      });
    }

    if (payment.status === "FAILED") {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "This payment has already failed",
      });
    }

    /*
     * Make sure the amount remains tied to the order.
     */
    const orderAmount = Number(order.total_price);
    const paymentAmount = Number(payment.amount);

    if (
      !Number.isFinite(orderAmount) ||
      !Number.isFinite(paymentAmount) ||
      Math.round(orderAmount * 100) !== Math.round(paymentAmount * 100)
    ) {
      await transaction.rollback();

      return res.status(409).json({
        success: false,
        message: "Payment amount does not match order amount",
      });
    }

    if (success === true) {
      payment.status = "SUCCESS";

      if (transaction_id) {
        payment.transaction_id = String(transaction_id);
      }

      await payment.save({
        transaction,
      });

      order.status = "PAID";

      await order.save({
        transaction,
      });

      await transaction.commit();

      /*
       * Notification is intentionally outside the database
       * transaction.
       *
       * Payment/order success must not be rolled back merely
       * because notification creation has a temporary failure.
       */
      await notifyPaymentSuccess({
        userId: order.customer_id,
        orderId: order.id,
        eventId: order.event_id,
        amount: payment.amount,
      });

      return res.json({
        success: true,
        message: "Sandbox payment confirmed successfully",

        data: {
          payment_id: payment.id,
          order_id: order.id,
          payment_status: payment.status,
          order_status: order.status,
        },
      });
    }

    /*
     * Failed payment
     */
    payment.status = "FAILED";

    if (transaction_id) {
      payment.transaction_id = String(transaction_id);
    }

    payment.failure_reason = "Sandbox payment failed";

    await payment.save({
      transaction,
    });

    order.status = "FAILED";

    await order.save({
      transaction,
    });

    await transaction.commit();

    await notifyPaymentFailed({
      userId: order.customer_id,
      orderId: order.id,
      amount: order.total_price,
      reason: "Sandbox payment failed",
    });

    return res.json({
      success: true,
      message: "Sandbox payment marked as failed",

      data: {
        payment_id: payment.id,
        order_id: order.id,
        payment_status: payment.status,
        order_status: order.status,
      },
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      console.error(
        "Sandbox rollback error:",
        rollbackError
      );
    }

    console.error(
      "Confirm Sandbox Payment Error:",
      error
    );

    return next(error);
  }
}


module.exports = {
  createSandboxPayment,
  confirmSandboxPayment,
};