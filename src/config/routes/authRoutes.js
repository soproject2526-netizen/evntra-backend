const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const {
  signup,
  signin,
  googleLogin,
  sendResetCode,
  verifyResetCode,
  resetPassword,
  logout,
} = require('../controllers/authController');
const requireAuth = require('../../middleware/requireAuth');
const upload = require('../../middleware/upload');

function limiter(windowMs, max, message) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({ success: false, message }),
  });
}

const AUTH_RATE_LIMIT_MULTIPLIER = Math.max(
  1,
  Number(process.env.AUTH_RATE_LIMIT_MULTIPLIER) || 1
);
const scaledAuthMax = (max) => Math.max(1, Math.round(max * AUTH_RATE_LIMIT_MULTIPLIER));

const loginLimiter = limiter(15 * 60 * 1000, scaledAuthMax(15), 'Too many login attempts. Try again later.');
const signupLimiter = limiter(60 * 60 * 1000, scaledAuthMax(20), 'Too many signup attempts. Try again later.');
const resetLimiter = limiter(15 * 60 * 1000, scaledAuthMax(8), 'Too many reset requests. Try again later.');
const verifyLimiter = limiter(15 * 60 * 1000, scaledAuthMax(15), 'Too many verification attempts. Try again later.');
const googleLimiter = limiter(15 * 60 * 1000, scaledAuthMax(20), 'Too many login attempts. Try again later.');

router.post('/signup', signupLimiter, upload.single('profile_image'), signup);
router.post('/signin', loginLimiter, signin);
router.post('/google-login', googleLimiter, googleLogin);
router.post('/forgot-password', resetLimiter, sendResetCode);
router.post('/verify-reset-code', verifyLimiter, verifyResetCode);
router.post('/reset-password', resetLimiter, resetPassword);
router.post('/logout', requireAuth, logout);

module.exports = router;
