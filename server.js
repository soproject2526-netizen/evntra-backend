// src/server.js
require('dotenv').config();

if (!process.env.JWT_SECRET) {
  console.error('FATAL: JWT_SECRET is not configured');
  process.exit(1);
}

const app = require('./src/app');
const http = require('http');
const server = http.createServer(app);
const { initSocket } = require('./src/sockets/socketServer');
const ensureSchema = require('./src/config/ensureSchema');

const io = initSocket(server);

const PORT = Number(process.env.PORT) || 4000;

// Protect against slowloris / hung requests
server.requestTimeout = 60 * 1000;
server.headersTimeout = 30 * 1000;
server.keepAliveTimeout = 20 * 1000;

(async () => {
  try {
    await ensureSchema();
  } catch (error) {
    console.error('Schema bootstrap failed:', error.message);
  }

  server.listen(PORT, () => console.log(`Server listening on ${PORT}`));
})();
