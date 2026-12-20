// src/config/db.js
require('dotenv').config();
const { Sequelize } = require('sequelize');

if (!process.env.DB_HOST || !process.env.DB_USER || !process.env.DB_NAME) {
  console.error('Missing required database environment variables');
  process.exit(1);
}

const isProduction = process.env.NODE_ENV === 'production';
const rejectUnauthorized =
  isProduction || process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true';

const dialectOptions = {
  ssl: {
    require: true,
    rejectUnauthorized,
    ...(process.env.DB_SSL_CA ? { ca: process.env.DB_SSL_CA.replace(/\\n/g, '\n') } : {}),
  },
};

console.info(
  `[db] TLS certificate verification ${rejectUnauthorized ? 'enabled' : 'disabled'} (${isProduction ? 'production' : 'local development'}).`,
);

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASS,
  {
    host: process.env.DB_HOST,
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
    dialectOptions,
  }
);

(async () => {
  try {
    await sequelize.authenticate();
    console.log('Database connection established successfully.');
  } catch (error) {
    console.error('DB Connection Error:', error.message);
  }
})();

module.exports = sequelize;
