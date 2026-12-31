const { ChatRoomMoreInfo, Message, User } = require('../config/models');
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

      const user = await User.findByPk(decoded.id, {
        attributes: ['id', 'status', 'token_version'],
      });
      if (!user) return next(new Error('Unauthorized'));

      const userData = typeof user.toJSON === 'function' ? user.toJSON() : user;
      if (userData.status === 'suspended' || userData.status === 'deleted') {
        return next(new Error('Unauthorized'));
      }
      if (
        userData.token_version !== undefined &&
        Number(decoded.tv ?? 0) !== Number(userData.token_version)
      ) {
        return next(new Error('Unauthorized'));
      }

      socket.user = { id: userData.id };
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

        const msg = await Message.create({
          room_id: roomId,
          sender_id: userId,
          message,
        });

        io.to(`chat:${roomId}`).emit('new-message', {
          id: msg.id,
          room_id: roomId,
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
