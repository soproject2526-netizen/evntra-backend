const { ChatRoomMoreInfo, ChatMessage, Event } = require('../models');
const { Op } = require('sequelize');

async function isRoomParticipant(roomId, userId) {
  const room = await ChatRoomMoreInfo.findOne({
    where: {
      id: roomId,
      [Op.or]: [{ user_id: userId }, { organizer_id: userId }],
    },
    attributes: ['id'],
  });
  return Boolean(room);
}

/**
 * POST /api/chats/start
 * Create or get chat room for event + user
 */
exports.startChat = async (req, res) => {
  try {
    const userId = req.user.id;
    const eventId = Number(req.body?.event_id);

    if (!Number.isSafeInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ success: false, message: 'event_id is required' });
    }

    const event = await Event.findByPk(eventId, {
      attributes: ['id', 'organizer_id', 'status'],
    });

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    if (!event.organizer_id) {
      return res.status(400).json({ success: false, message: 'Event has no organizer' });
    }

    const [room] = await ChatRoomMoreInfo.findOrCreate({
      where: {
        event_id: eventId,
        user_id: userId,
      },
      defaults: {
        organizer_id: event.organizer_id,
      },
    });

    res.json({
      chat_room_id: room.id,
      organizer_id: event.organizer_id,
    });
  } catch (err) {
    console.error('Start chat error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to start chat' });
  }
};

/**
 * GET /api/chats/:roomId/messages
 * Cursor-based message loading (participants only)
 */
exports.getMessages = async (req, res) => {
  try {
    const userId = req.user.id;
    const roomId = Number(req.params.roomId);
    const cursorRaw = req.query.cursor;

    if (!Number.isSafeInteger(roomId) || roomId <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid roomId' });
    }

    const allowed = await isRoomParticipant(roomId, userId);
    if (!allowed) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    let cursor = null;
    if (cursorRaw !== undefined) {
      cursor = Number(cursorRaw);
      if (!Number.isSafeInteger(cursor) || cursor <= 0) {
        return res.status(400).json({ success: false, message: 'Invalid cursor' });
      }
    }

    const messages = await ChatMessage.findAll({
      where: {
        chat_room_id: roomId,
        ...(cursor && { id: { [Op.lt]: cursor } }),
      },
      order: [['id', 'DESC']],
      limit: 30,
    });

    res.json(messages.reverse());
  } catch (err) {
    console.error('Get messages error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load messages' });
  }
};
