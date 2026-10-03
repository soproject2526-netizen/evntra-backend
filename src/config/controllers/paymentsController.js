// src/controllers/paymentsController.js

const {
  Payment,
  Order,
} = require("../models");

const {
  PAYMENT_METHODS,
  PAYMENT_SUB_METHODS,
} = require("../enums");

const {
  createRazorpayOrder,
  verifyPaymentSignature,
  fetchRazorpayPayment,
  fetchRazorpayOrder,
  razorpayKeyId,
} = require("../../services/razorpayService");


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
        message:
          `Payment cannot be created for an order with status ${order.status}`,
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
 * POST /api/payments/razorpay/order
 *
 * Creates a Razorpay Order for an existing
 * Eventra payment attempt.
 *
 * IMPORTANT:
 * The client sends payment_id only.
 * Amount is ALWAYS read from the Eventra database.
 */
async function createRazorpayPaymentOrder(
  req,
  res,
  next
) {
  try {
    const customer_id = req.user?.id;
    const { payment_id } = req.body;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!payment_id) {
      return res.status(400).json({
        success: false,
        message: "payment_id is required",
      });
    }

    const parsedPaymentId = Number(payment_id);

    if (
      !Number.isInteger(parsedPaymentId) ||
      parsedPaymentId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment_id",
      });
    }

    const payment = await Payment.findOne({
      where: {
        id: parsedPaymentId,
      },

      attributes: [
        "id",
        "order_id",
        "amount",
        "currency",
        "payment_method",
        "payment_sub_method",
        "status",
        "gateway_order_id",
        "gateway_payment_id",
      ],

      include: [
        {
          model: Order,
          as: "order",

          attributes: [
            "id",
            "customer_id",
            "total_price",
            "status",
          ],
        },
      ],
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    if (!payment.order) {
      return res.status(404).json({
        success: false,
        message: "Associated order not found",
      });
    }

    /*
     * Security:
     *
     * The payment must belong to the authenticated
     * user's order.
     */
    if (
      Number(payment.order.customer_id) !==
      Number(customer_id)
    ) {
      return res.status(403).json({
        success: false,
        message: "You are not allowed to use this payment",
      });
    }

    /*
     * A completed payment must never be used to
     * create another Razorpay order.
     */
    if (payment.status === "SUCCESS") {
      return res.status(400).json({
        success: false,
        message: "This payment has already been completed",
      });
    }

    /*
     * The Eventra order must still be payable.
     */
    if (payment.order.status !== "PENDING") {
      return res.status(400).json({
        success: false,
        message:
          `Payment cannot be processed for an order with status ${payment.order.status}`,
      });
    }

    /*
     * Only PENDING Eventra payment attempts can
     * be connected to a new Razorpay order.
     */
    if (payment.status !== "PENDING") {
      return res.status(400).json({
        success: false,
        message:
          `Payment cannot be processed because its status is ${payment.status}`,
      });
    }

    /*
     * IMPORTANT:
     *
     * The source of truth for the amount is the
     * Eventra Order.
     */
    const orderAmount = Number(
      payment.order.total_price
    );

    if (
      !Number.isFinite(orderAmount) ||
      orderAmount <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid order amount",
      });
    }

    /*
     * Keep Eventra Payment amount consistent
     * with Eventra Order amount.
     */
    const paymentAmount = Number(payment.amount);

    if (
      !Number.isFinite(paymentAmount) ||
      paymentAmount <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment amount",
      });
    }

    if (
      Math.round(paymentAmount * 100) !==
      Math.round(orderAmount * 100)
    ) {
      return res.status(409).json({
        success: false,
        message:
          "Payment amount does not match the order amount",
      });
    }

    /*
     * If a Razorpay order has already been created
     * for this Eventra payment attempt, return the
     * existing order instead of creating another one.
     *
     * This protects against repeated API calls.
     */
    if (payment.gateway_order_id) {
      return res.json({
        success: true,
        message:
          "Existing Razorpay order returned successfully",

        data: {
          payment_id: payment.id,
          order_id: payment.order_id,
          razorpay_order_id:
            payment.gateway_order_id,
          amount: orderAmount,
          currency: payment.currency,
          razorpay_key_id: razorpayKeyId,
        },
      });
    }

    /*
     * Create the Razorpay Order.
     *
     * Receipt remains internal to Eventra and is
     * generated by the server.
     */
    const razorpayOrder =
      await createRazorpayOrder({
        amount: orderAmount,
        currency: payment.currency || "INR",
        receipt:
          `evt_${payment.order_id}_${payment.id}`,
      });

    if (
      !razorpayOrder ||
      !razorpayOrder.id
    ) {
      return res.status(502).json({
        success: false,
        message:
          "Razorpay did not return a valid order",
      });
    }

    /*
     * Store the Razorpay Order ID in Eventra.
     */
    await payment.update({
      gateway_order_id: razorpayOrder.id,
    });

    return res.status(201).json({
      success: true,
      message:
        "Razorpay order created successfully",

      data: {
        payment_id: payment.id,
        order_id: payment.order_id,
        razorpay_order_id: razorpayOrder.id,
        amount: orderAmount,
        currency:
          razorpayOrder.currency ||
          payment.currency ||
          "INR",
        razorpay_key_id: razorpayKeyId,
      },
    });
  } catch (error) {
    console.error(
      "Create Razorpay Order Error:",
      error
    );

    return next(error);
  }
}


/**
 * POST /api/payments/razorpay/verify
 *
 * Verifies a Razorpay Checkout payment.
 *
 * NOTE:
 * This endpoint will be completed with the final
 * Eventra SUCCESS/PAID state transition in the next
 * verification phase.
 */
async function verifyRazorpayPayment(
  req,
  res,
  next
) {
  try {
    const customer_id = req.user?.id;

    const {
      payment_id,
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
    } = req.body;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (
      !payment_id ||
      !razorpay_payment_id ||
      !razorpay_order_id ||
      !razorpay_signature
    ) {
      return res.status(400).json({
        success: false,
        message:
          "payment_id, razorpay_payment_id, razorpay_order_id and razorpay_signature are required",
      });
    }

    const parsedPaymentId = Number(payment_id);

    if (
      !Number.isInteger(parsedPaymentId) ||
      parsedPaymentId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment_id",
      });
    }

    const payment = await Payment.findOne({
      where: {
        id: parsedPaymentId,
      },

      attributes: [
        "id",
        "order_id",
        "amount",
        "currency",
        "status",
        "gateway_order_id",
        "gateway_payment_id",
        "gateway_signature",
      ],

      include: [
        {
          model: Order,
          as: "order",

          attributes: [
            "id",
            "customer_id",
            "total_price",
            "status",
          ],
        },
      ],
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    if (!payment.order) {
      return res.status(404).json({
        success: false,
        message: "Associated order not found",
      });
    }

    if (
      Number(payment.order.customer_id) !==
      Number(customer_id)
    ) {
      return res.status(403).json({
        success: false,
        message:
          "You are not allowed to verify this payment",
      });
    }

    /*
     * If Eventra already marked this payment SUCCESS,
     * return the existing result instead of processing
     * the same callback again.
     */
    if (payment.status === "SUCCESS") {
      return res.json({
        success: true,
        message: "Payment already verified",

        data: {
          payment_id: payment.id,
          order_id: payment.order_id,
          payment_status: payment.status,
          gateway_payment_id:
            payment.gateway_payment_id,
        },
      });
    }

    /*
     * The Razorpay Order ID must match the one
     * generated and stored by Eventra.
     */
    if (
      !payment.gateway_order_id ||
      payment.gateway_order_id !==
        razorpay_order_id
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Razorpay order ID does not match the Eventra payment",
      });
    }

    /*
     * Verify the cryptographic signature.
     */
    const signatureValid =
      verifyPaymentSignature({
        razorpayOrderId:
          payment.gateway_order_id,
        razorpayPaymentId:
          razorpay_payment_id,
        razorpaySignature:
          razorpay_signature,
      });

    if (!signatureValid) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid Razorpay payment signature",
      });
    }

    /*
     * Fetch the payment directly from Razorpay.
     *
     * We do NOT trust only the mobile callback.
     */
    const razorpayPayment =
      await fetchRazorpayPayment(
        razorpay_payment_id
      );

    /*
     * Verify that Razorpay's payment belongs
     * to the expected Razorpay Order.
     */
    if (
      razorpayPayment.order_id !==
      payment.gateway_order_id
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Razorpay payment does not belong to the expected order",
      });
    }

    /*
     * Verify the amount.
     */
    const expectedAmountInSmallestUnit =
      Math.round(Number(payment.amount) * 100);

    if (
      Number(razorpayPayment.amount) !==
      expectedAmountInSmallestUnit
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Razorpay payment amount does not match the Eventra payment amount",
      });
    }

    /*
     * At this stage we have:
     *
     * 1. Authenticated Eventra user
     * 2. Correct Eventra Payment
     * 3. Correct Eventra Order
     * 4. Correct Razorpay Order
     * 5. Valid Razorpay signature
     * 6. Correct Razorpay payment
     * 7. Correct payment amount
     *
     * The final captured/paid state transition
     * will be completed in the next backend phase
     * after we verify the exact Razorpay response
     * against your account's checkout behavior.
     */

    return res.json({
      success: true,
      message:
        "Razorpay payment verification checks passed",

      data: {
        payment_id: payment.id,
        order_id: payment.order_id,
        razorpay_payment_id:
          razorpay_payment_id,
        razorpay_order_id:
          razorpay_order_id,
        razorpay_status:
          razorpayPayment.status,
        payment_status:
          payment.status,
      },
    });
  } catch (error) {
    console.error(
      "Verify Razorpay Payment Error:",
      error
    );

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
    console.error(
      "Get Payments Error:",
      error
    );

    return next(error);
  }
}


module.exports = {
  createPayment,
  createRazorpayPaymentOrder,
  verifyRazorpayPayment,
  getPaymentsByOrderId,
};