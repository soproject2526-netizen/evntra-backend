const { Notification } = require('../config/models');

const MAX_LIMIT = 50;

const NOTIFICATION_TYPES = {
  BOOKING_CONFIRMED: 'BOOKING_CONFIRMED',
  BOOKING_CANCELLED: 'BOOKING_CANCELLED',
  BOOKING_COMPLETED: 'BOOKING_COMPLETED',
  PAYMENT_SUCCESS: 'PAYMENT_SUCCESS',
  PAYMENT_CONFIRMED: 'PAYMENT_CONFIRMED',
  PAYMENT_FAILED: 'PAYMENT_FAILED',
  EVENT_CREATED: 'EVENT_CREATED',
  EVENT_UPDATED: 'EVENT_UPDATED',
  EVENT_CANCELLED: 'EVENT_CANCELLED',
  INVITE_RECEIVED: 'INVITE_RECEIVED',
  INVITE_ACCEPTED: 'INVITE_ACCEPTED',
  REVIEW_REQUEST: 'REVIEW_REQUEST',
  REVIEW_RECEIVED: 'REVIEW_RECEIVED',
  KYC_APPROVED: 'KYC_APPROVED',
  KYC_REJECTED: 'KYC_REJECTED',
  WITHDRAWAL_REQUESTED: 'WITHDRAWAL_REQUESTED',
};

const notificationService = {
  async createNotification({
    userId,
    type,
    title,
    message,
    referenceType = null,
    referenceId = null,
  }) {
    if (!userId) {
      throw new Error('userId is required');
    }

    if (!type) {
      throw new Error('Notification type is required');
    }

    if (!title) {
      throw new Error('Notification title is required');
    }

    if (!message) {
      throw new Error('Notification message is required');
    }

    return Notification.create({
      user_id: userId,
      type,
      title: String(title).slice(0, 200),
      message: String(message).slice(0, 1000),
      reference_type: referenceType ? String(referenceType).slice(0, 50) : null,
      reference_id: referenceId ?? null,
      is_read: false,
    });
  },

  // Fire-and-forget notification creation. A notification failure must never
  // roll back or fail the business operation that triggered it.
  async notifySafely(payload) {
    try {
      return await this.createNotification(payload);
    } catch (error) {
      console.error('Notification creation failed:', error?.name || 'Error');
      return null;
    }
  },

  async notifyManySafely(payloads = []) {
    const items = (payloads || []).filter(
      (item) => item && item.userId && item.type
    );
    if (items.length === 0) return [];
    const results = await Promise.allSettled(
      items.map((item) => this.createNotification(item))
    );
    results.forEach((result) => {
      if (result.status === 'rejected') {
        console.error('Notification creation failed:', result.reason?.name || 'Error');
      }
    });
    return results;
  },

  async getNotifications(userId, page = 1, limit = 20) {
    const safePage = Math.min(10000, Math.max(Number(page) || 1, 1));

    const safeLimit = Math.min(
      Math.max(Number(limit) || 20, 1),
      MAX_LIMIT
    );

    const offset = (safePage - 1) * safeLimit;

    const result = await Notification.findAndCountAll({
      where: {
        user_id: userId,
      },

      attributes: [
        'id',
        'type',
        'title',
        'message',
        'reference_type',
        'reference_id',
        'is_read',
        'created_at',
        'updated_at',
      ],

      order: [
        ['created_at', 'DESC'],
        ['id', 'DESC'],
      ],

      limit: safeLimit,
      offset,

      distinct: true,
    });

    return {
      notifications: result.rows,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total: result.count,
        total_pages: Math.ceil(result.count / safeLimit),
        has_next_page:
          safePage < Math.ceil(result.count / safeLimit),
      },
    };
  },

  async getUnreadCount(userId) {
    const count = await Notification.count({
      where: {
        user_id: userId,
        is_read: false,
      },
    });

    return count;
  },

  async markAsRead(notificationId, userId) {
    const [updatedRows] = await Notification.update(
      {
        is_read: true,
      },
      {
        where: {
          id: notificationId,
          user_id: userId,
          is_read: false,
        },
      }
    );

    if (updatedRows === 0) {
      const notification = await Notification.findOne({
        where: {
          id: notificationId,
          user_id: userId,
        },
        attributes: ['id', 'is_read'],
      });

      if (!notification) {
        return null;
      }

      return notification;
    }

    return Notification.findOne({
      where: {
        id: notificationId,
        user_id: userId,
      },
    });
  },

  async markAllAsRead(userId) {
    const [updatedRows] = await Notification.update(
      {
        is_read: true,
      },
      {
        where: {
          user_id: userId,
          is_read: false,
        },
      }
    );

    return updatedRows;
  },
};

notificationService.NOTIFICATION_TYPES = NOTIFICATION_TYPES;

module.exports = notificationService;