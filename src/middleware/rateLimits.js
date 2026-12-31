const rateLimit = require('express-rate-limit');

const RATE_LIMIT_MULTIPLIER = Math.max(
  1,
  Number(process.env.RATE_LIMIT_MULTIPLIER) || 1
);

function createLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    max: Math.max(1, Math.round(max * RATE_LIMIT_MULTIPLIER)),
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({
        success: false,
        message: message || 'Too many requests. Please try again later.',
      }),
  });
}

module.exports = {
  createLimiter,
  orderCreate: createLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many booking attempts. Please try again later.',
  }),
  payment: createLimiter({
    windowMs: 15 * 60 * 1000,
    max: 40,
    message: 'Too many payment attempts. Please try again later.',
  }),
  webhook: createLimiter({
    windowMs: 60 * 1000,
    max: 300,
    message: 'Too many webhook requests.',
  }),
  withdrawal: createLimiter({
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: 'Too many withdrawal requests. Please try again later.',
  }),
  kycSubmit: createLimiter({
    windowMs: 60 * 60 * 1000,
    max: 10,
    message: 'Too many KYC submissions. Please try again later.',
  }),
  eventCreate: createLimiter({
    windowMs: 60 * 60 * 1000,
    max: 20,
    message: 'Too many event creation attempts. Please try again later.',
  }),
  mediaUpload: createLimiter({
    windowMs: 60 * 60 * 1000,
    max: 60,
    message: 'Too many uploads. Please try again later.',
  }),
  profileUpload: createLimiter({
    windowMs: 60 * 60 * 1000,
    max: 20,
    message: 'Too many profile updates. Please try again later.',
  }),
  interaction: createLimiter({
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many requests. Please slow down.',
  }),
  comment: createLimiter({
    windowMs: 5 * 60 * 1000,
    max: 20,
    message: 'Too many comments. Please slow down.',
  }),
  invite: createLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many invite requests. Please try again later.',
  }),
  share: createLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many share requests. Please try again later.',
  }),
  chat: createLimiter({
    windowMs: 15 * 60 * 1000,
    max: 100,
    message: 'Too many chat requests. Please slow down.',
  }),
  review: createLimiter({
    windowMs: 60 * 60 * 1000,
    max: 20,
    message: 'Too many review requests. Please try again later.',
  }),
  admin: createLimiter({
    windowMs: 60 * 1000,
    max: 120,
    message: 'Too many admin requests. Please slow down.',
  }),
  notification: createLimiter({
    windowMs: 60 * 1000,
    max: 120,
    message: 'Too many notification requests. Please slow down.',
  }),
};
