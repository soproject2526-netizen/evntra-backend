const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const path = require('path');

const app = express();
const isProduction = process.env.NODE_ENV === 'production';

// Railway terminates TLS in front of the app (single trusted proxy hop).
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.set('json escape', true);
app.set('query parser', 'simple');

// ---------- Security headers ----------
app.use(
  helmet({
    contentSecurityPolicy: false, // API only; no HTML rendered
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: isProduction
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
  })
);

// ---------- CORS allowlist ----------
const configuredOrigins = [
  ...(process.env.CORS_ORIGINS || '').split(','),
  process.env.APP_URL || '',
]
  .map((o) => o.trim())
  .filter(Boolean);

const allowedOrigins = new Set(configuredOrigins);

if (!isProduction) {
  allowedOrigins.add('http://localhost:3000');
  allowedOrigins.add('http://localhost:5173');
  allowedOrigins.add('http://localhost:8080');
}

app.use(
  cors({
    origin(origin, callback) {
      // Native apps / server-to-server requests send no Origin header.
      if (!origin) return callback(null, true);
      if (allowedOrigins.has(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key'],
    credentials: false,
    maxAge: 600,
  })
);

// ---------- Request logging (no headers/body/tokens) ----------
if (!isProduction) {
  app.use(morgan('tiny'));
}

// ---------- Body parsing with hard size limits ----------
// rawBody is kept for HMAC verification of payment webhooks.
app.use(
  express.json({
    limit: '1mb',
    strict: true,
    verify: (req, res, buf) => {
      req.rawBody = buf;
    },
  })
);
app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 100 }));

// ---------- Request hygiene: duplicate params / prototype pollution ----------
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function hasForbiddenKeys(value, depth = 0) {
  if (value === null || typeof value !== 'object') return false;
  if (depth > 20) return true;
  if (Array.isArray(value)) return value.some((v) => hasForbiddenKeys(v, depth + 1));
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys(value[key], depth + 1)) return true;
  }
  return false;
}

app.use((req, res, next) => {
  if (Object.values(req.query || {}).some((v) => Array.isArray(v) || (v !== null && typeof v === 'object'))) {
    return res.status(400).json({ success: false, message: 'Invalid query parameters' });
  }
  if (hasForbiddenKeys(req.query) || hasForbiddenKeys(req.body)) {
    return res.status(400).json({ success: false, message: 'Invalid request payload' });
  }
  return next();
});

// ---------- Method hardening ----------
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);
app.use((req, res, next) => {
  if (!ALLOWED_METHODS.has(req.method)) {
    return res.status(405).json({ success: false, message: 'Method Not Allowed' });
  }
  return next();
});

// ---------- Global rate limit ----------
app.use(
  rateLimit({
    windowMs: 60 * 1000,
    max: Math.max(1, Number(process.env.API_RATE_LIMIT_MAX) || 120),
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) =>
      res.status(429).json({
        success: false,
        message: 'Too many requests. Please try again later.',
      }),
  })
);

// ---------- Routes ----------
const routes = require('./config/routes');
app.use('/api', routes);

// ---------- Static uploads (non-sensitive event media only) ----------
app.use(
  '/uploads',
  express.static(path.join(__dirname, '../uploads'), {
    dotfiles: 'deny',
    index: false,
    redirect: false,
    fallthrough: true,
    maxAge: '1d',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  })
);

// ---------- Health check (no internal details) ----------
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// ---------- 404 for unknown API routes ----------
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, message: 'Not Found' });
});

// ---------- Global error handler ----------
const errorHandler = require('./middleware/errorHandler');
app.use(errorHandler);

module.exports = app;
