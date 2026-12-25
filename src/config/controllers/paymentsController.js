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
  notifyPaymentSuccess,
  notifyPaymentFailed,
} = require("../../services/paymentNotificationService");
const auditLog = require("../../utils/auditLog");

const {
  createRazorpayOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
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
    } = req.body || {};

    const customer_id = req.user?.id;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const parsedOrderId = Number(order_id);
    if (!Number.isSafeInteger(parsedOrderId) || parsedOrderId <= 0 || !payment_method) {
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
    console.error("Create Payment Error:", error?.name || "Error");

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
    const { payment_id } = req.body || {};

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
 * Verifies a Razorpay Checkout payment and completes
 * the corresponding Eventra payment/order.
 */
async function verifyRazorpayPayment(req, res, next) {
  try {
    const customer_id = req.user?.id;

    const {
      payment_id,
      razorpay_payment_id,
      razorpay_order_id,
      razorpay_signature,
    } = req.body || {};

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (
      !payment_id ||
      typeof razorpay_payment_id !== "string" || !razorpay_payment_id.trim() ||
      typeof razorpay_order_id !== "string" || !razorpay_order_id.trim() ||
      typeof razorpay_signature !== "string" || !razorpay_signature.trim()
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
        "transaction_id",
        "failure_reason",
      ],

      include: [
        {
          model: Order,
          as: "order",

          attributes: [
            "id",
            "event_id",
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
     * Payment must belong to the authenticated user.
     */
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
     * Idempotency:
     * If Eventra already completed this payment,
     * do not process it again.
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
          gateway_order_id:
            payment.gateway_order_id,
        },
      });
    }

    /*
     * Eventra payment must still be pending.
     */
    if (payment.status !== "PENDING") {
      return res.status(400).json({
        success: false,
        message:
          `Payment cannot be verified because its status is ${payment.status}`,
      });
    }

    /*
     * Eventra order must still be pending.
     */
    if (payment.order.status !== "PENDING") {
      return res.status(400).json({
        success: false,
        message:
          `Payment cannot be verified because order status is ${payment.order.status}`,
      });
    }

    /*
     * Razorpay Order ID must match the order
     * generated by Eventra.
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
     * Verify the cryptographic Razorpay signature.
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
     * This prevents us from trusting only the
     * mobile application's callback.
     */
    const razorpayPayment =
      await fetchRazorpayPayment(
        razorpay_payment_id
      );

    if (!razorpayPayment) {
      return res.status(502).json({
        success: false,
        message:
          "Unable to fetch payment details from Razorpay",
      });
    }

    /*
     * Razorpay payment must belong to the
     * expected Razorpay order.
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
     * Verify payment amount.
     */
    const expectedAmountInSmallestUnit =
      Math.round(
        Number(payment.amount) * 100
      );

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
     * Verify currency.
     */
    const expectedCurrency =
      String(
        payment.currency || "INR"
      ).toUpperCase();

    const razorpayCurrency =
      String(
        razorpayPayment.currency || ""
      ).toUpperCase();

    if (
      razorpayCurrency !==
      expectedCurrency
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Razorpay payment currency does not match the Eventra payment currency",
      });
    }

    /*
     * A successful Eventra payment requires the
     * Razorpay payment to be captured.
     *
     * Do not mark Eventra as SUCCESS merely because
     * the signature is valid.
     */
    if (
      String(
        razorpayPayment.status || ""
      ).toLowerCase() !== "captured"
    ) {
      return res.status(409).json({
        success: false,
        message:
          `Razorpay payment is not captured. Current status: ${razorpayPayment.status}`,
        data: {
          payment_id: payment.id,
          order_id: payment.order_id,
          razorpay_payment_id:
            razorpay_payment_id,
          razorpay_order_id:
            razorpay_order_id,
          razorpay_status:
            razorpayPayment.status,
        },
      });
    }

    /*
     * Final database transition.
     *
     * Payment:
     * PENDING -> SUCCESS
     *
     * Order:
     * PENDING -> PAID
     *
     * Both changes happen inside one Sequelize
     * transaction so they remain consistent.
     */
    const sequelize =
      Payment.sequelize;

    let paymentCompleted = false;

    await sequelize.transaction(
      async (transaction) => {
        /*
         * Re-read the payment with a row lock.
         *
         * This protects against two verification
         * requests arriving at nearly the same time.
         */
        const lockedPayment =
          await Payment.findOne({
            where: {
              id: payment.id,
            },

            transaction,

            lock: transaction.LOCK.UPDATE,
          });

        if (!lockedPayment) {
          throw new Error(
            "Payment disappeared during verification"
          );
        }

        /*
         * Another request may have completed the
         * payment while this request was running.
         */
        if (
          lockedPayment.status ===
          "SUCCESS"
        ) {
          return;
        }

        if (
          lockedPayment.status !==
          "PENDING"
        ) {
          const conflict = new Error(
            `Payment cannot be completed because its status is ${lockedPayment.status}`
          );
          conflict.status = 409;
          throw conflict;
        }

        const lockedOrder =
          await Order.findOne({
            where: {
              id: payment.order_id,
            },

            transaction,

            lock: transaction.LOCK.UPDATE,
          });

        if (!lockedOrder) {
          const notFound = new Error(
            "Associated order not found during payment completion"
          );
          notFound.status = 404;
          throw notFound;
        }

        /*
         * Check order status BEFORE updating payment so a second attempt
         * cannot be committed as SUCCESS for an order already PAID.
         */
        if (
          lockedOrder.status ===
          "PAID"
        ) {
          return;
        }

        if (
          lockedOrder.status !==
          "PENDING"
        ) {
          const conflict = new Error(
            `Order cannot be marked PAID because its status is ${lockedOrder.status}`
          );
          conflict.status = 409;
          throw conflict;
        }

        await lockedPayment.update(
          {
            status: "SUCCESS",

            gateway_payment_id:
              razorpay_payment_id,

            gateway_signature:
              razorpay_signature,

            transaction_id:
              razorpay_payment_id,

            failure_reason: null,
          },
          {
            transaction,
          }
        );

        await lockedOrder.update(
          {
            status: "PAID",
          },
          {
            transaction,
          }
        );

        paymentCompleted = true;
      }
    );

    if (paymentCompleted) {
      await notifyPaymentSuccess({
        userId: payment.order.customer_id,
        orderId: payment.order.id,
        eventId: payment.order.event_id,
        amount: payment.amount,
      });
    }

    /*
     * Final successful response.
     */
    return res.json({
      success: true,
      message:
        "Razorpay payment verified and Eventra order paid successfully",

      data: {
        payment_id: payment.id,
        order_id: payment.order_id,

        payment_status:
          "SUCCESS",

        order_status:
          "PAID",

        razorpay_payment_id:
          razorpay_payment_id,

        razorpay_order_id:
          razorpay_order_id,

        razorpay_status:
          razorpayPayment.status,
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
    const parsedOrderId = Number(req.params.order_id);

    const customer_id = req.user?.id;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!Number.isSafeInteger(parsedOrderId) || parsedOrderId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid order_id",
      });
    }

    const order = await Order.findOne({
      where: {
        id: parsedOrderId,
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


/**
 * POST /api/payments/:payment_id/fail
 *
 * Marks an authenticated customer's PENDING payment attempt as
 * FAILED (for example after a Razorpay checkout failure) and
 * notifies them. The order stays PENDING so the customer can retry.
 */
async function markPaymentFailed(req, res, next) {
  try {
    const customer_id = req.user?.id;
    const paymentId = Number(req.params.payment_id);

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!Number.isInteger(paymentId) || paymentId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment ID",
      });
    }

    const failureReason = String(
      req.body?.failure_reason || "Payment was not completed"
    )
      .trim()
      .slice(0, 500);

    const payment = await Payment.findOne({
      where: { id: paymentId },
      include: [
        {
          model: Order,
          as: "order",
          attributes: ["id", "customer_id", "total_price", "status"],
        },
      ],
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment not found",
      });
    }

    if (
      !payment.order ||
      Number(payment.order.customer_id) !== Number(customer_id)
    ) {
      return res.status(403).json({
        success: false,
        message: "You are not allowed to update this payment",
      });
    }

    if (payment.status === "FAILED") {
      return res.json({
        success: true,
        message: "Payment was already marked as failed",
        data: {
          payment_id: payment.id,
          order_id: payment.order_id,
          payment_status: "FAILED",
          order_status: payment.order.status,
        },
      });
    }

    if (payment.status !== "PENDING") {
      return res.status(409).json({
        success: false,
        message: `Payment cannot be marked failed because its status is ${payment.status}`,
      });
    }

    const sequelize = Payment.sequelize;
    let markedFailed = false;

    await sequelize.transaction(async (transaction) => {
      const lockedPayment = await Payment.findOne({
        where: { id: payment.id },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!lockedPayment || lockedPayment.status === "FAILED") return;
      if (lockedPayment.status !== "PENDING") {
        const conflict = new Error(
          `Payment cannot be marked failed because its status is ${lockedPayment.status}`
        );
        conflict.status = 409;
        throw conflict;
      }

      await lockedPayment.update(
        {
          status: "FAILED",
          failure_reason: failureReason || "Payment was not completed",
        },
        { transaction }
      );
      markedFailed = true;
    });

    if (markedFailed) {
      await notifyPaymentFailed({
        userId: payment.order.customer_id,
        orderId: payment.order.id,
        amount: payment.amount,
        reason: failureReason,
      });
    }

    return res.json({
      success: true,
      message: "Payment marked as failed",
      data: {
        payment_id: payment.id,
        order_id: payment.order_id,
        payment_status: "FAILED",
        order_status: payment.order.status,
      },
    });
  } catch (error) {
    console.error("Mark Payment Failed Error:", error?.name || "Error");
    return next(error);
  }
}


/**
 * POST /api/payments/razorpay/webhook
 *
 * Server-to-server Razorpay webhook receiver.
 * - Verifies the HMAC signature against the raw request body.
 * - Re-verifies captured payments with the Razorpay API.
 * - Applies state changes inside one transaction with row locks.
 * - Idempotent: repeated deliveries do not double-credit or re-notify.
 */
async function razorpayWebhook(req, res, next) {
  try {
    const signature = req.headers["x-razorpay-signature"];

    if (!verifyWebhookSignature({ rawBody: req.rawBody, signature })) {
      return res.status(401).json({
        success: false,
        message: "Invalid webhook signature",
      });
    }

    const body = req.body && typeof req.body === "object" ? req.body : {};
    const eventName = typeof body.event === "string" ? body.event : "";
    const entity = body.payload?.payment?.entity;

    if (
      !["payment.captured", "payment.failed", "order.paid"].includes(eventName) ||
      !entity ||
      typeof entity !== "object"
    ) {
      return res.status(200).json({ success: true, message: "Event ignored" });
    }

    const gatewayPaymentId = String(entity.id || "").trim();
    const gatewayOrderId = String(entity.order_id || "").trim();

    if (
      !gatewayPaymentId ||
      !gatewayOrderId ||
      gatewayPaymentId.length > 100 ||
      gatewayOrderId.length > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid webhook payload",
      });
    }

    const paymentLookup = await Payment.findOne({
      where: { gateway_order_id: gatewayOrderId },
      attributes: ["id", "order_id", "amount", "currency", "status", "gateway_payment_id"],
      include: [
        {
          model: Order,
          as: "order",
          attributes: ["id", "event_id", "customer_id", "total_price", "status"],
        },
      ],
    });

    // Unknown gateway order: acknowledge so Razorpay does not retry forever.
    if (!paymentLookup || !paymentLookup.order) {
      return res.status(200).json({ success: true, message: "No matching payment" });
    }

    if (eventName === "payment.failed") {
      const rawReason =
        entity.error_description ||
        entity.error_reason ||
        entity.error?.description ||
        "Payment failed at gateway";
      const failureReason = String(rawReason).trim().slice(0, 500) || "Payment failed at gateway";

      let markedFailed = false;

      await Payment.sequelize.transaction(async (transaction) => {
        const lockedPayment = await Payment.findOne({
          where: { id: paymentLookup.id },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });

        if (!lockedPayment || lockedPayment.status !== "PENDING") return;

        await lockedPayment.update(
          {
            status: "FAILED",
            failure_reason: failureReason,
          },
          { transaction }
        );
        markedFailed = true;
      });

      if (markedFailed) {
        await notifyPaymentFailed({
          userId: paymentLookup.order.customer_id,
          orderId: paymentLookup.order.id,
          amount: paymentLookup.amount,
          reason: failureReason,
        });
      }

      return res.status(200).json({ success: true, message: "Payment failure processed" });
    }

    // Captured/paid events: verify directly with Razorpay before changing state.
    let razorpayPayment;
    try {
      razorpayPayment = await fetchRazorpayPayment(gatewayPaymentId);
    } catch (fetchError) {
      console.error("Razorpay webhook fetch failed:", fetchError?.message || "unknown");
      return res.status(502).json({
        success: false,
        message: "Unable to verify payment with Razorpay",
      });
    }

    if (
      !razorpayPayment ||
      String(razorpayPayment.id) !== gatewayPaymentId ||
      String(razorpayPayment.order_id) !== gatewayOrderId ||
      String(razorpayPayment.status || "").toLowerCase() !== "captured"
    ) {
      return res.status(400).json({
        success: false,
        message: "Razorpay payment verification failed",
      });
    }

    const expectedAmount = Math.round(Number(paymentLookup.amount) * 100);
    if (
      !Number.isFinite(expectedAmount) ||
      expectedAmount <= 0 ||
      Number(razorpayPayment.amount) !== expectedAmount
    ) {
      console.error("Razorpay webhook amount mismatch for payment:", paymentLookup.id);
      return res.status(400).json({
        success: false,
        message: "Payment amount mismatch",
      });
    }

    if (
      String(razorpayPayment.currency || "").toUpperCase() !==
      String(paymentLookup.currency || "INR").toUpperCase()
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment currency mismatch",
      });
    }

    let paymentCompleted = false;
    let reconciliationRequired = false;

    await Payment.sequelize.transaction(async (transaction) => {
      const lockedPayment = await Payment.findOne({
        where: { id: paymentLookup.id },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!lockedPayment) return;

      // Idempotent replay of an already completed payment.
      if (lockedPayment.status === "SUCCESS") {
        return;
      }

      if (lockedPayment.status !== "PENDING" && lockedPayment.status !== "FAILED") {
        return;
      }

      const lockedOrder = await Order.findOne({
        where: { id: paymentLookup.order_id },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!lockedOrder) {
        throw new Error("Associated order not found during webhook processing");
      }

      // Never mark a second payment attempt as successful for an order
      // that was already paid by another attempt.
      if (lockedOrder.status === "PAID") {
        return;
      }

      if (lockedOrder.status !== "PENDING") {
        // E.g. order expired by background job right before Razorpay captured payment.
        // Do NOT silently mark PAID (inventory may be released); log for refund/reconciliation.
        auditLog({
          actorRole: "system",
          action: "WEBHOOK_CAPTURED_ON_NON_PENDING_ORDER",
          targetType: "ORDER",
          targetId: lockedOrder.id,
          outcome: "reconciliation_required",
          details: {
            payment_id: lockedPayment.id,
            gateway_payment_id: gatewayPaymentId,
            gateway_order_id: gatewayOrderId,
            order_status: lockedOrder.status,
          },
        });
        reconciliationRequired = true;
        return;
      }

      if (
        Math.round(Number(lockedOrder.total_price) * 100) !== expectedAmount
      ) {
        throw new Error("Order amount does not match verified payment amount");
      }

      await lockedPayment.update(
        {
          status: "SUCCESS",
          gateway_payment_id: gatewayPaymentId,
          transaction_id: gatewayPaymentId,
          failure_reason: null,
        },
        { transaction }
      );

      await lockedOrder.update({ status: "PAID" }, { transaction });

      paymentCompleted = true;
    });

    if (paymentCompleted) {
      await notifyPaymentSuccess({
        userId: paymentLookup.order.customer_id,
        orderId: paymentLookup.order.id,
        eventId: paymentLookup.order.event_id,
        amount: paymentLookup.amount,
      });
    }

    if (reconciliationRequired) {
      return res.status(200).json({
        success: true,
        needs_reconciliation: true,
        message: "Payment captured for non-pending order; flagged for reconciliation",
      });
    }

    return res.status(200).json({
      success: true,
      message: paymentCompleted ? "Payment captured and order paid" : "Webhook already processed",
    });
  } catch (error) {
    if (error?.name === "SequelizeUniqueConstraintError") {
      // Another request already recorded this gateway payment ID.
      return res.status(200).json({ success: true, message: "Webhook already processed" });
    }
    console.error("Razorpay Webhook Error:", error?.message || "unknown");
    return next(error);
  }
}


module.exports = {
  createPayment,
  createRazorpayPaymentOrder,
  verifyRazorpayPayment,
  markPaymentFailed,
  getPaymentsByOrderId,
  razorpayWebhook,
};