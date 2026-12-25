const Razorpay = require("razorpay");
const crypto = require("crypto");

const razorpayKeyId = process.env.RAZORPAY_KEY_ID;
const razorpayKeySecret = process.env.RAZORPAY_KEY_SECRET;

if (!razorpayKeyId || !razorpayKeySecret) {
  throw new Error(
    "Razorpay configuration is missing. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET."
  );
}

const razorpay = new Razorpay({
  key_id: razorpayKeyId,
  key_secret: razorpayKeySecret,
});

/**
 * Creates a Razorpay Order.
 *
 * Eventra stores INR amounts as rupees/paise decimals.
 * Razorpay Orders API expects the smallest currency unit.
 *
 * Example:
 * Eventra amount: ₹2000.00
 * Razorpay amount: 200000 paise
 */
async function createRazorpayOrder({
  amount,
  currency = "INR",
  receipt,
}) {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error("Invalid Razorpay order amount");
  }

  const amountInSmallestUnit = Math.round(amount * 100);

  if (
    !Number.isSafeInteger(amountInSmallestUnit) ||
    amountInSmallestUnit <= 0
  ) {
    throw new Error("Invalid Razorpay amount in smallest currency unit");
  }

  return razorpay.orders.create({
    amount: amountInSmallestUnit,
    currency,
    receipt,
  });
}

/**
 * Verifies Razorpay Checkout signature.
 *
 * HMAC SHA256 input:
 *
 * razorpay_order_id + "|" + razorpay_payment_id
 */
function verifyPaymentSignature({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature,
}) {
  if (
    typeof razorpayOrderId !== "string" || !razorpayOrderId.trim() ||
    typeof razorpayPaymentId !== "string" || !razorpayPaymentId.trim() ||
    typeof razorpaySignature !== "string" || !razorpaySignature.trim()
  ) {
    return false;
  }

  const generatedSignature = crypto
    .createHmac("sha256", razorpayKeySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");

  const expectedBuffer = Buffer.from(
    generatedSignature,
    "utf8"
  );

  const receivedBuffer = Buffer.from(
    razorpaySignature,
    "utf8"
  );

  /*
   * timingSafeEqual throws if the buffer lengths differ.
   * Therefore check the length first.
   */
  if (expectedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(
    expectedBuffer,
    receivedBuffer
  );
}

/**
 * Verifies a Razorpay webhook signature using the raw request body.
 * Razorpay signs the exact raw body bytes with HMAC-SHA256 using the
 * webhook secret configured in the Razorpay dashboard.
 */
function verifyWebhookSignature({ rawBody, signature }) {
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (
    !webhookSecret ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/i.test(signature) ||
    !rawBody ||
    !Buffer.isBuffer(rawBody)
  ) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", webhookSecret)
    .update(rawBody)
    .digest("hex");

  const expectedBuffer = Buffer.from(expected, "utf8");
  const receivedBuffer = Buffer.from(signature.toLowerCase(), "utf8");

  if (expectedBuffer.length !== receivedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

/**
 * Fetches a Razorpay payment by payment ID.
 */
async function fetchRazorpayPayment(paymentId) {
  if (!paymentId) {
    throw new Error("Razorpay payment ID is required");
  }

  return razorpay.payments.fetch(paymentId);
}

/**
 * Fetches a Razorpay order by order ID.
 */
async function fetchRazorpayOrder(orderId) {
  if (!orderId) {
    throw new Error("Razorpay order ID is required");
  }

  return razorpay.orders.fetch(orderId);
}

module.exports = {
  createRazorpayOrder,
  verifyPaymentSignature,
  verifyWebhookSignature,
  fetchRazorpayPayment,
  fetchRazorpayOrder,
  razorpayKeyId,
};