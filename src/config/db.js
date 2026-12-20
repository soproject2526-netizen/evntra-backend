// src/config/db.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Sequelize } = require('sequelize');

if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
  console.error('Missing required database environment variables');
  process.exit(1);
}

const host = String(process.env.DB_HOST).trim();
const isProduction = process.env.NODE_ENV === 'production';

function readCertificate(value) {
  if (!value) return null;

  const normalized = String(value).replace(/\\n/g, '\n').trim();

  // Inline PEM content (possibly stored as a single line with \n escapes).
  if (normalized.includes('-----BEGIN CERTIFICATE-----')) {
    return `${normalized}\n`;
  }

  // Otherwise treat the value as a path to a PEM file.
  try {
    const filePath = path.isAbsolute(normalized)
      ? normalized
      : path.resolve(process.cwd(), normalized);

    if (fs.existsSync(filePath)) {
      return fs.readFileSync(filePath, 'utf8');
    }
  } catch (error) {
    // Ignore unreadable CA path; caller logs a safe warning later.
  }

  return null;
}

function loadCaCertificate() {
  const fromEnv = readCertificate(process.env.DB_SSL_CA);
  if (fromEnv) return { pem: fromEnv, source: 'DB_SSL_CA' };

  const fromPath = readCertificate(process.env.DB_SSL_CA_PATH);
  if (fromPath) return { pem: fromPath, source: 'DB_SSL_CA_PATH' };

  // Railway's managed MySQL server uses an auto-generated self-signed CA.
  // Pin the bundled CA for Railway database hosts so certificate verification
  // stays enabled instead of disabling TLS verification.
  const isRailwayHost =
    /(^|\.)proxy\.rlwy\.net$/i.test(host) ||
    /(^|\.)railway\.internal$/i.test(host);

  if (isRailwayHost) {
    const bundledPath = path.resolve(
      __dirname,
      '../../certs/railway-mysql-ca.pem',
    );

    try {
      if (fs.existsSync(bundledPath)) {
        return {
          pem: fs.readFileSync(bundledPath, 'utf8'),
          source: 'bundled Railway CA',
        };
      }
    } catch (error) {
      // Fall through to the warning below.
    }
  }

  return null;
}

const explicitReject = process.env.DB_SSL_REJECT_UNAUTHORIZED;
const caInfo = loadCaCertificate();

// Production verifies TLS by default. Local development keeps the previous
// permissive default unless verification is explicitly enabled or a CA is set.
// Explicit `DB_SSL_REJECT_UNAUTHORIZED=false` remains available as an escape
// hatch (for example if the database provider rotates its self-signed CA).
let rejectUnauthorized;
if (explicitReject === 'false') {
  rejectUnauthorized = false;
} else if (explicitReject === 'true') {
  rejectUnauthorized = true;
} else {
  rejectUnauthorized = isProduction || Boolean(caInfo);
}

const ssl = {
  require: true,
  rejectUnauthorized,
};

if (caInfo && rejectUnauthorized) {
  ssl.ca = caInfo.pem;
}

console.info(
  `[db] TLS certificate verification ${rejectUnauthorized ? 'enabled' : 'disabled'} (${isProduction ? 'production' : 'local development'})` +
    (caInfo && rejectUnauthorized ? ` using ${caInfo.source}` : ''),
);

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASS,
  {
    host,
    port: Number(process.env.DB_PORT) || 3306,
    dialect: 'mysql',
    logging: process.env.DB_LOGGING === 'true' ? console.log : false,
    timezone: '+05:30',
    pool: {
      max: 10,
      min: 0,
      acquire: 30000,
      idle: 10000,
    },
    define: {
      underscored: true,
      timestamps: true,
    },
    dialectOptions: {
      ssl,
    },
  }
);

(async () => {
  try {
    await sequelize.authenticate();
    console.log('Database connection established successfully.');
  } catch (error) {
    console.error(
      'DB Connection Error:',
      error?.name || 'Error',
      error?.code || error?.parent?.code || '',
    );
  }
})();

module.exports = sequelize;
