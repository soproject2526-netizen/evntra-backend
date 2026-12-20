// src/sockets/socketServer.js
const { Server } = require('socket.io');
const { Message, ChatRoomMoreInfo, User, sequelize } = require('../config/models');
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

  // Authenticate socket using strict JWT verification and DB lookup.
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
        attributes: ['id', 'full_name', 'first_name', 'last_name', 'profile_image', 'role'],
      });

      if (!user) return next(new Error('Authentication error'));

      const u = user.toJSON();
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

    socket.on('join_room', async ({ room } = {}) => {
      try {
        if (!(await canAccessRoom(socket.user, room))) {
          return socket.emit('error', 'Access denied');
        }
        socket.join(`room:${Number(room)}`);
        socket.to(`room:${Number(room)}`).emit('user_joined', { user: socket.user, room: Number(room) });
      } catch (err) {
        socket.emit('error', 'Failed to join room');
      }
    });

    socket.on('leave_room', ({ room } = {}) => {
      const id = Number(room);
      if (!Number.isSafeInteger(id) || id <= 0) return;
      socket.leave(`room:${id}`);
      socket.to(`room:${id}`).emit('user_left', { user: socket.user, room: id });
    });

    socket.on('send_message', async (payload = {}) => {
      try {
        const roomId = Number(payload.room);
        const text = typeof payload.message === 'string' ? payload.message.trim().slice(0, 4000) : '';

        if (!Number.isSafeInteger(roomId) || roomId <= 0 || !text) return;

        // Simple per-socket rate limit (30 messages / minute)
        const now = Date.now();
        const bucket = (messageBuckets.get(socket.id) || []).filter((t) => now - t < 60000);
        if (bucket.length >= 30) return;
        bucket.push(now);
        messageBuckets.set(socket.id, bucket);

        if (!(await canAccessRoom(socket.user, roomId))) {
          return socket.emit('error', 'Unauthorized');
        }

        const saved = await Message.create({
          room_id: roomId,
          sender_id: socket.user.id,
          message: text,
          attachments: payload.attachments ? JSON.stringify(payload.attachments) : null,
        });

        io.to(`room:${roomId}`).emit('new_message', {
          id: saved.id,
          room_id: roomId,
          sender: { id: socket.user.id, name: socket.user.name, avatar_url: socket.user.avatar_url },
          message: text,
          attachments: payload.attachments || null,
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

module.exports = { initSocket };
