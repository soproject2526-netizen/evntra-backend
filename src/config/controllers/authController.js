require('dotenv').config();
const crypto = require('crypto');
const { City, User } = require('../models');
const { hashPassword, comparePassword } = require('../../utils/hash');
const { signToken } = require('../../utils/jwt');
const nodemailer = require('nodemailer');
const cloudinary = require('../cloudinary');
const { validateFileBuffer } = require('../../utils/fileMagicBytes');
const { OAuth2Client } = require('google-auth-library');
const auditLog = require('../../utils/auditLog');
const { verifyTotpCode } = require('../../utils/totp');

// ================= HELPERS =================
const RESET_CODE_TTL_MS = 10 * 60 * 1000;

const COMMON_PASSWORDS = new Set([
  'password', 'password1', 'password123', '12345678', '123456789', '1234567890',
  'qwerty123', 'qwertyui', 'abcd1234', 'iloveyou', 'admin123', 'welcome1',
  'letmein1', 'monkey123', 'dragon123', 'football1', 'baseball1', '11111111',
  '00000000', 'abc12345', 'password!', 'passw0rd', 'p@ssw0rd', 'qwerty12',
]);

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  return value.trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;
}

function isValidPhone(phone) {
  return /^\+?[0-9]{7,15}$/.test(String(phone || '').replace(/[\s-]/g, ''));
}

function validatePassword(password) {
  if (typeof password !== 'string') return 'Password is required';
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Password is too long';
  if (password.length > 128) return 'Password is too long';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'Password is too common';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must contain at least one letter and one number';
  }
  return null;
}

// Hash OTP so the plaintext code is never stored in the database.
// Truncated to 10 hex chars to fit the existing reset_code VARCHAR(10) column.
function hashCode(email, code, purpose = 'otp') {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not configured');
  }
  return crypto
    .createHmac('sha256', secret)
    .update(`${purpose}:${email}:${code}`)
    .digest('hex')
    .slice(0, 10);
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

// In-memory throttle for reset-code attempts (single instance).
const resetAttempts = new Map();
const MAX_RESET_ATTEMPTS = 5;
const resetAttemptWindowMs = 15 * 60 * 1000;

function getAttempts(email) {
  const entry = resetAttempts.get(email);
  if (!entry) return 0;
  if (Date.now() - entry.firstAt > resetAttemptWindowMs) {
    resetAttempts.delete(email);
    return 0;
  }
  return entry.count;
}

function recordAttempt(email) {
  const entry = resetAttempts.get(email);
  if (!entry || Date.now() - entry.firstAt > resetAttemptWindowMs) {
    resetAttempts.set(email, { count: 1, firstAt: Date.now() });
  } else {
    entry.count += 1;
  }
}

function clearAttempts(email) {
  resetAttempts.delete(email);
}

function parseCityId(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const cityId = Number(value.trim());
    return Number.isSafeInteger(cityId) && cityId > 0 ? cityId : null;
  }
  return null;
}

// ================= EMAIL TRANSPORTER =================
const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST || 'smtp.gmail.com',
  port: Number(process.env.EMAIL_PORT) || 587,
  secure: Number(process.env.EMAIL_PORT) === 465,
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
  tls: {
    rejectUnauthorized: true,
  },
});

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

// ================= GOOGLE LOGIN =================
async function googleLogin(req, res) {
  try {
    const { idToken } = req.body || {};

    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(503).json({
        success: false,
        message: 'Google login is not configured',
      });
    }

    if (!idToken || typeof idToken !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Google token missing',
      });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();

    if (!payload || payload.email_verified !== true || !payload.email) {
      return res.status(401).json({
        success: false,
        message: 'Google account email is not verified',
      });
    }

    const email = normalizeEmail(payload.email);
    const fullName = String(payload.name || email.split('@')[0]).slice(0, 150);
    const photo = payload.picture || null;

    let user = await User.findOne({ where: { email } });

    if (!user) {
      user = await User.create({
        first_name: fullName,
        last_name: '',
        full_name: fullName,
        email,
        phone: null,
        city_id: null,
        profile_image: photo,
        password_hash: 'GOOGLE_LOGIN',
        is_verified: true,
      });
    }

    if (user.status === 'suspended' || user.status === 'deleted') {
      return res.status(403).json({
        success: false,
        message: 'Account is disabled or suspended',
      });
    }

    const token = signToken({
      id: user.id,
      email: user.email,
      role: user.role,
      tv: Number(user.token_version || 0),
    });

    return res.json({
      success: true,
      token,
      user: {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        city_id: user.city_id,
        profile_image: user.profile_image,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('Google login failed:', err.message);
    return res.status(401).json({
      success: false,
      message: 'Google login failed',
    });
  }
}

// ================= SIGN UP =================
async function signup(req, res, next) {
  try {
    const {
      first_name,
      last_name,
      email,
      phone,
      mobile,
      password,
      confirm_password,
      city_id,
    } = req.body || {};

    const finalPhone = phone || mobile;
    const selectedCityId = parseCityId(city_id);
    const normalizedEmail = normalizeEmail(email);

    if (
      !first_name ||
      !last_name ||
      !normalizedEmail ||
      !password ||
      !finalPhone
    ) {
      return res.status(400).json({ success: false, message: 'All fields are required' });
    }

    if (typeof first_name !== 'string' || typeof last_name !== 'string') {
      return res.status(400).json({ success: false, message: 'Invalid name' });
    }

    const firstName = first_name.trim().slice(0, 100);
    const lastName = last_name.trim().slice(0, 100);

    if (!firstName || !lastName || firstName.length > 100 || lastName.length > 100) {
      return res.status(400).json({ success: false, message: 'Invalid name' });
    }

    if (!isValidEmail(normalizedEmail)) {
      return res.status(400).json({ success: false, message: 'A valid email is required' });
    }

    if (!isValidPhone(finalPhone)) {
      return res.status(400).json({ success: false, message: 'A valid phone number is required' });
    }

    const passwordError = validatePassword(password);
    if (passwordError) {
      return res.status(400).json({ success: false, message: passwordError });
    }

    if (confirm_password !== undefined && password !== confirm_password) {
      return res.status(400).json({ success: false, message: 'Passwords do not match' });
    }

    if (selectedCityId == null) {
      return res.status(400).json({
        success: false,
        message: 'A valid city is required',
      });
    }

    const selectedCity = await City.findByPk(selectedCityId);
    if (!selectedCity) {
      return res.status(400).json({
        success: false,
        message: 'Selected city was not found',
      });
    }

    const exists = await User.findOne({ where: { email: normalizedEmail } });
    if (exists) {
      return res.status(409).json({ success: false, message: 'Email already in use' });
    }

    const password_hash = await hashPassword(password);
    const full_name = `${firstName} ${lastName}`;

    let imageUrl = null;

    if (req.file) {
      const magicCheck = validateFileBuffer(req.file.buffer, req.file.mimetype);
      if (!magicCheck.valid) {
        return res.status(400).json({ success: false, message: magicCheck.reason || 'Invalid image file' });
      }
      const result = await new Promise((resolve, reject) => {
        cloudinary.uploader
          .upload_stream({ folder: 'profile_images' }, (error, result) => {
            if (error) return reject(error);
            resolve(result);
          })
          .end(req.file.buffer);
      });

      imageUrl = result.secure_url;
    }

    // Explicit allowlist of fields; role is always forced to "user".
    const user = await User.create({
      first_name: firstName,
      last_name: lastName,
      full_name,
      email: normalizedEmail,
      phone: String(finalPhone).trim().slice(0, 50),
      password_hash,
      city_id: selectedCityId,
      profile_image: imageUrl,
      role: 'user',
    });

    const token = signToken({
      id: user.id,
      email: user.email,
      role: user.role,
      tv: Number(user.token_version || 0),
    });

    return res.status(201).json({
      success: true,
      user: {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        city_id: user.city_id,
        profile_image: user.profile_image,
        role: user.role,
      },
      token,
    });
  } catch (err) {
    if (
      err?.name === 'SequelizeUniqueConstraintError' ||
      err?.original?.code === 'ER_DUP_ENTRY' ||
      err?.parent?.code === 'ER_DUP_ENTRY'
    ) {
      return res.status(409).json({
        success: false,
        message: 'Email is already registered',
      });
    }
    return next(err);
  }
}

// ================= SIGN IN =================
async function signin(req, res, next) {
  try {
    const { email, password, city_id } = req.body || {};
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || typeof password !== 'string' || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password required',
      });
    }

    const selectedCityId =
      city_id === undefined || city_id === null || city_id === ''
        ? null
        : parseCityId(city_id);

    if (
      city_id !== undefined &&
      city_id !== null &&
      city_id !== '' &&
      selectedCityId == null
    ) {
      return res.status(400).json({
        success: false,
        message: 'A valid city is required',
      });
    }

    const demoHash = '$2b$12$4rxP/A0mS.834hNL5.uOie0h9gjHVAoKHiTNK6aju1l/Okr6tG1bG';

    const user = await User.findOne({ where: { email: normalizedEmail } });

    const hasValidHash =
      !!user &&
      typeof user.password_hash === 'string' &&
      /^\$2[aby]\$/.test(user.password_hash);

    // Compare against a dummy hash when the account/hash is unavailable so
    // response timing does not reveal whether the email is registered.
    let ok = false;
    try {
      ok = await comparePassword(
        password,
        hasValidHash ? user.password_hash : demoHash
      );
    } catch (e) {
      ok = false;
    }

    if (!hasValidHash || !ok) {
      return res.status(401).json({ success: false, message: 'Invalid credentials' });
    }

    if (user.status === 'suspended' || user.status === 'deleted') {
      return res.status(403).json({ success: false, message: 'Account is disabled or suspended' });
    }

    // Enforce Admin MFA and audit logging even on the unified /api/auth/signin route.
    if (user.role === 'admin') {
      if (process.env.ADMIN_MFA_REQUIRED === 'true' && !user.mfa_enabled) {
        return res.status(403).json({
          success: false,
          message: 'Admin MFA enrollment is required.',
        });
      }
      if (user.mfa_enabled && !user.mfa_secret) {
        return res.status(403).json({
          success: false,
          message: 'Admin MFA configuration is incomplete.',
        });
      }
      if (user.mfa_enabled && user.mfa_secret) {
        const mfaCode = String(req.body?.mfa_code || '').trim();
        if (!verifyTotpCode(user.mfa_secret, mfaCode)) {
          auditLog({
            actorId: user.id,
            actorRole: 'admin',
            action: 'ADMIN_LOGIN_MFA',
            targetType: 'ADMIN',
            targetId: user.id,
            outcome: 'failure',
            requestId: req.headers['x-request-id'],
          });
          return res.status(401).json({
            success: false,
            requires_mfa: true,
            message: 'Valid MFA code is required.',
          });
        }
      }
      auditLog({
        actorId: user.id,
        actorRole: 'admin',
        action: 'ADMIN_LOGIN',
        targetType: 'ADMIN',
        targetId: user.id,
        outcome: 'success',
        requestId: req.headers['x-request-id'],
      });
    }

    if (selectedCityId != null) {
      const selectedCity = await City.findByPk(selectedCityId);
      if (!selectedCity) {
        return res.status(400).json({
          success: false,
          message: 'Selected city was not found',
        });
      }

      if (Number(user.city_id) !== selectedCityId) {
        user.city_id = selectedCityId;
        await user.save();
      }
    }

    const token = signToken({ id: user.id, email: user.email, role: user.role, tv: Number(user.token_version || 0) });

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        city_id: user.city_id,
        profile_image: user.profile_image,
        role: user.role,
      },
    });
  } catch (err) {
    next(err);
  }
}

// ================= SEND RESET CODE =================
async function sendResetCode(req, res, next) {
  try {
    const { email } = req.body || {};
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || !isValidEmail(normalizedEmail)) {
      return res.status(400).json({ success: false, message: 'A valid email is required' });
    }

    // Always return the same response to prevent account enumeration.
    const genericResponse = {
      success: true,
      message: 'If that email is registered, a reset code has been sent.',
    };

    const user = await User.findOne({ where: { email: normalizedEmail } });
    if (!user || user.status === 'suspended' || user.status === 'deleted') {
      return res.json(genericResponse);
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const hashedCode = hashCode(normalizedEmail, code, 'otp');

    // Overwrites any previous code, invalidating it.
    user.reset_code = hashedCode;
    user.reset_code_expiry = new Date(Date.now() + RESET_CODE_TTL_MS);
    await user.save();

    try {
      await transporter.sendMail({
        from: `"Event App" <${process.env.EMAIL_USER}>`,
        to: user.email,
        subject: 'Your Password Reset Code',
        text: `Your OTP for password reset is ${code}. It will expire in 10 minutes.`,
        html: `
          <h3>Password Reset</h3>
          <p>Your OTP is:</p>
          <h2>${code}</h2>
          <p>This code will expire in 10 minutes.</p>
        `,
      });
    } catch (mailError) {
      console.error('Reset email send failed:', mailError.message);
      // Still do not reveal account existence details.
      return res.json(genericResponse);
    }

    return res.json(genericResponse);
  } catch (err) {
    next(err);
  }
}

// ================= VERIFY CODE =================
async function verifyResetCode(req, res, next) {
  try {
    const { email, code } = req.body || {};
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || !code) {
      return res.status(400).json({
        success: false,
        message: 'Email and code are required',
      });
    }

    if (getAttempts(normalizedEmail) >= MAX_RESET_ATTEMPTS) {
      return res.status(429).json({
        success: false,
        message: 'Too many attempts. Please request a new code later.',
      });
    }

    const user = await User.findOne({ where: { email: normalizedEmail } });

    const invalid = () => {
      recordAttempt(normalizedEmail);
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired code',
      });
    };

    if (!user || !user.reset_code || !user.reset_code_expiry) {
      return invalid();
    }

    if (new Date() > new Date(user.reset_code_expiry)) {
      return invalid();
    }

    const expected = hashCode(normalizedEmail, String(code).trim(), 'otp');

    if (!safeEqual(user.reset_code, expected)) {
      return invalid();
    }

    // Mark as verified with a short-lived, email-bound marker (never raw OTP).
    user.reset_code = hashCode(normalizedEmail, 'verified', 'reset-marker');
    user.reset_code_expiry = new Date(Date.now() + RESET_CODE_TTL_MS);
    await user.save();

    clearAttempts(normalizedEmail);

    return res.json({
      success: true,
      message: 'Code verified successfully',
    });
  } catch (err) {
    next(err);
  }
}

// ================= RESET PASSWORD =================
async function resetPassword(req, res, next) {
  try {
    const { email, newPassword } = req.body || {};
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Email and newPassword required',
      });
    }

    const passwordError = validatePassword(newPassword);
    if (passwordError) {
      return res.status(400).json({ success: false, message: passwordError });
    }

    const user = await User.findOne({ where: { email: normalizedEmail } });

    if (
      !user ||
      user.status === 'suspended' ||
      user.status === 'deleted' ||
      !user.reset_code ||
      !user.reset_code_expiry
    ) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset request',
      });
    }

    if (new Date() > new Date(user.reset_code_expiry)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or expired reset request',
      });
    }

    const marker = hashCode(normalizedEmail, 'verified', 'reset-marker');

    if (!safeEqual(user.reset_code, marker)) {
      return res.status(400).json({
        success: false,
        message: 'Code not verified',
      });
    }

    const newHash = await hashPassword(newPassword);

    // Single-use: consume the reset marker and expiry.
    user.password_hash = newHash;
    user.reset_code = null;
    user.reset_code_expiry = null;
    user.token_version = Number(user.token_version || 0) + 1;
    await user.save();

    clearAttempts(normalizedEmail);

    return res.json({
      success: true,
      message: 'Password reset successfully',
    });
  } catch (err) {
    next(err);
  }
}

// ================= LOGOUT (REVOKE TOKENS) =================
async function logout(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    const user = await User.findByPk(userId);
    if (user) {
      user.token_version = Number(user.token_version || 0) + 1;
      await user.save();
    }
    return res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  signup,
  signin,
  googleLogin,
  sendResetCode,
  verifyResetCode,
  resetPassword,
  logout,
};
