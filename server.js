require('dotenv').config();

const isProduction = process.env.NODE_ENV === 'production';

if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not configured');
  process.exit(1);
}

if (isProduction && process.env.JWT_SECRET.length < 32) {
  console.error('FATAL: JWT_SECRET must be at least 32 characters in production');
  process.exit(1);
}

const app = require('./src/app');
const http = require('http');
const server = http.createServer(app);
const { initSocket } = require('./src/sockets/socketServer');
const ensureSchema = require('./src/config/ensureSchema');
const { expirePendingOrders } = require('./src/services/orderExpiryService');

initSocket(server);

const PORT = Number(process.env.PORT) || 4000;

// Protect against slowloris / hung requests
server.requestTimeout = 60 * 1000;
server.headersTimeout = 30 * 1000;
server.keepAliveTimeout = 20 * 1000;

// Periodically expire abandoned PENDING orders and restore ticket inventory (SEC-G17)
const ORDER_EXPIRY_INTERVAL_MS = 5 * 60 * 1000;
let expiryTimer = null;

function startOrderExpiryScheduler() {
  const run = async () => {
    try {
      await expirePendingOrders();
    } catch (err) {
      console.error('Order expiry job failed:', err?.message || 'Error');
    }
  };
  expiryTimer = setInterval(run, ORDER_EXPIRY_INTERVAL_MS);
  if (typeof expiryTimer.unref === 'function') {
    expiryTimer.unref();
  }
}

function shutdown(signal) {
  console.log(`${signal} received. Shutting down gracefully...`);
  if (expiryTimer) clearInterval(expiryTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10 * 1000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason?.message || reason);
});

(async () => {
  try {
    await ensureSchema();
  } catch (error) {
    console.error('Schema bootstrap failed:', error.message);
  }

  server.listen(PORT, () => {
    console.log(`Server listening on ${PORT}`);
    startOrderExpiryScheduler();
  });
})();
