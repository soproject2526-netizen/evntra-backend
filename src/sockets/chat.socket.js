const { ChatRoomMoreInfo, ChatMessage, User } = require('../config/models');
const { Op } = require('sequelize');
const { verifyToken } = require('../utils/jwt');

const onlineUsers = new Map();

module.exports = (io) => {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== 'string' || !token) return next(new Error('Unauthorized'));

      const decoded = verifyToken(token);
      if (!decoded || !decoded.id) return next(new Error('Unauthorized'));

      const user = await User.findByPk(decoded.id, { attributes: ['id'] });
      if (!user) return next(new Error('Unauthorized'));

      socket.user = { id: user.id };
      return next();
    } catch (err) {
      return next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.user.id;
    const buckets = [];

    onlineUsers.set(userId, socket.id);

    socket.on('join-room', async (roomId) => {
      try {
        const id = Number(roomId);
        if (!Number.isSafeInteger(id) || id <= 0) {
          return socket.emit('error', 'Access denied');
        }

        const room = await ChatRoomMoreInfo.findOne({
          where: {
            id,
            [Op.or]: [{ user_id: userId }, { organizer_id: userId }],
          },
        });

        if (!room) {
          return socket.emit('error', 'Access denied');
        }

        socket.join(`chat:${id}`);
      } catch (err) {
        socket.emit('error', 'Failed to join room');
      }
    });

    socket.on('send-message', async (payload = {}) => {
      try {
        const roomId = Number(payload.roomId);
        const message = typeof payload.message === 'string' ? payload.message.trim().slice(0, 4000) : '';

        if (!Number.isSafeInteger(roomId) || roomId <= 0 || !message) {
          return socket.emit('error', 'Invalid payload');
        }

        const now = Date.now();
        while (buckets.length && now - buckets[0] > 60000) buckets.shift();
        if (buckets.length >= 30) return socket.emit('error', 'Too many messages');
        buckets.push(now);

        const room = await ChatRoomMoreInfo.findOne({
          where: {
            id: roomId,
            [Op.or]: [{ user_id: userId }, { organizer_id: userId }],
          },
        });

        if (!room) {
          return socket.emit('error', 'Unauthorized');
        }

        const msg = await ChatMessage.create({
          chat_room_id: roomId,
          sender_id: userId,
          message,
        });

        io.to(`chat:${roomId}`).emit('new-message', {
          id: msg.id,
          chat_room_id: roomId,
          sender_id: userId,
          message: msg.message,
          created_at: msg.created_at,
        });
      } catch (err) {
        socket.emit('error', 'Message send failed');
      }
    });

    socket.on('disconnect', () => {
      onlineUsers.delete(userId);
    });
  });
};
