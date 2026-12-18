// src/server.js (updated)
require('dotenv').config();
const app = require('./src/app');
const http = require('http');
const server = http.createServer(app);
const { initSocket } = require('./src/sockets/socketServer');
const ensureSchema = require('./src/config/ensureSchema');

const io = initSocket(server);

const PORT = process.env.PORT || 4000;

(async () => {
  try {
    await ensureSchema();
  } catch (error) {
    console.error('Schema bootstrap failed:', error.message);
  }

  server.listen(PORT, () => console.log(`Server listening on ${PORT}`));
})();
