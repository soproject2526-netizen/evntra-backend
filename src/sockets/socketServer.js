// src/sockets/socketServer.js
const { Server } = require('socket.io');
const { Message, ChatRoomMoreInfo, User } = require('../config/models');
const { Op } = require('sequelize');
const { verifyToken } = require('../utils/jwt');

function buildAllowedOrigins() {
  const list = [
    ...(process.env.CORS_ORIGINS || '').split(','),
    process.env.APP_URL || '',
  ]
    .map((o) => o.trim())
    .filter(Boolean);
  if (process.env.NODE_ENV !== 'production') {
    list.push('http://localhost:3000', 'http://localhost:5173', 'http://localhost:8080');
  }
  return list;
}

function sanitizeAttachments(raw) {
  if (!Array.isArray(raw)) return null;
  const safe = [];
  for (const item of raw.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const url = typeof item.url === 'string' ? item.url.trim() : '';
    if (!/^https:\/\//i.test(url) || url.length > 1000) continue;
    safe.push({
      url,
      type: typeof item.type === 'string' ? item.type.trim().slice(0, 40) : 'file',
    });
  }
  return safe.length > 0 ? safe : null;
}

function initSocket(server) {
  const allowedOrigins = buildAllowedOrigins();

  const io = new Server(server, {
    cors: {
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(null, false);
      },
      methods: ['GET', 'POST'],
    },
    maxHttpBufferSize: 1e6,
  });

  // Authenticate socket using strict JWT verification, account status, and token_version.
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || !token) {
        return next(new Error('Authentication error'));
      }

      const payload = verifyToken(token);
      if (!payload || !payload.id) {
        return next(new Error('Authentication error'));
      }

      const user = await User.findByPk(payload.id, {
        attributes: [
          'id',
          'full_name',
          'first_name',
          'last_name',
          'profile_image',
          'role',
          'status',
          'token_version',
        ],
      });

      if (!user) return next(new Error('Authentication error'));

      const u = typeof user.toJSON === 'function' ? user.toJSON() : user;

      // Reject suspended/deleted accounts immediately (SEC-C20)
      if (u.status === 'suspended' || u.status === 'deleted') {
        return next(new Error('Authentication error'));
      }

      // Reject revoked tokens after logout or password reset (SEC-C12 / SEC-C13)
      if (
        u.token_version !== undefined &&
        Number(payload.tv ?? 0) !== Number(u.token_version)
      ) {
        return next(new Error('Authentication error'));
      }

      socket.user = {
        id: u.id,
        name: u.full_name || `${u.first_name || ''} ${u.last_name || ''}`.trim(),
        avatar_url: u.profile_image || null,
        role: u.role,
      };

      return next();
    } catch (err) {
      return next(new Error('Authentication error'));
    }
  });

  async function canAccessRoom(user, roomId) {
    const id = Number(roomId);
    if (!Number.isSafeInteger(id) || id <= 0) return false;

    const room = await ChatRoomMoreInfo.findOne({
      where: {
        id,
        [Op.or]: [{ user_id: user.id }, { organizer_id: user.id }],
      },
      attributes: ['id'],
    });

    return Boolean(room);
  }

  io.on('connection', (socket) => {
    const messageBuckets = new Map();

    socket.on('join_room', async (data) => {
      try {
        const room = data && typeof data === 'object' ? data.room : null;
        if (!(await canAccessRoom(socket.user, room))) {
          return socket.emit('error', 'Access denied');
        }
        const id = Number(room);
        socket.join(`room:${id}`);
        socket.to(`room:${id}`).emit('user_joined', { user: socket.user, room: id });
      } catch (err) {
        socket.emit('error', 'Failed to join room');
      }
    });

    socket.on('leave_room', (data) => {
      const room = data && typeof data === 'object' ? data.room : null;
      const id = Number(room);
      if (!Number.isSafeInteger(id) || id <= 0) return;
      socket.leave(`room:${id}`);
      socket.to(`room:${id}`).emit('user_left', { user: socket.user, room: id });
    });

    socket.on('send_message', async (data) => {
      try {
        const payload = data && typeof data === 'object' ? data : {};
        const roomId = Number(payload.room);
        const text = typeof payload.message === 'string' ? payload.message.trim().slice(0, 4000) : '';

        if (!Number.isSafeInteger(roomId) || roomId <= 0 || !text) return;

        // Per-socket rate limit (30 messages / minute)
        const now = Date.now();
        const bucket = (messageBuckets.get(socket.id) || []).filter((t) => now - t < 60000);
        if (bucket.length >= 30) {
          return socket.emit('error', 'Too many messages');
        }
        bucket.push(now);
        messageBuckets.set(socket.id, bucket);

        if (!(await canAccessRoom(socket.user, roomId))) {
          return socket.emit('error', 'Unauthorized');
        }

        const safeAttachments = sanitizeAttachments(payload.attachments);

        const saved = await Message.create({
          room_id: roomId,
          sender_id: socket.user.id,
          message: text,
          attachments: safeAttachments ? JSON.stringify(safeAttachments) : null,
        });

        io.to(`room:${roomId}`).emit('new_message', {
          id: saved.id,
          room_id: roomId,
          sender: { id: socket.user.id, name: socket.user.name, avatar_url: socket.user.avatar_url },
          message: text,
          attachments: safeAttachments,
          created_at: saved.created_at,
        });
      } catch (err) {
        console.error('send_message error');
      }
    });

    socket.on('disconnect', () => {
      messageBuckets.delete(socket.id);
    });
  });

  return io;
}

module.exports = { initSocket, sanitizeAttachments };
