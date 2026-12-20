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
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false,
    maxAge: 600,
  })
);

// ---------- Request logging (no headers/body/tokens) ----------
if (!isProduction) {
  app.use(morgan('tiny'));
}

// ---------- Body parsing with hard size limits ----------
app.use(express.json({ limit: '1mb', strict: true }));
app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 100 }));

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
    max: 120,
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
