const express = require('express');
const router = express.Router();
const authMiddleware = require('../../middleware/authMiddleware');
const rateLimits = require('../../middleware/rateLimits');

const notificationController =
  require('../controllers/notificationController');

router.get(
  '/',
  authMiddleware,
  rateLimits.notification,
  notificationController.getNotifications
);

router.get(
  '/unread-count',
  authMiddleware,
  rateLimits.notification,
  notificationController.getUnreadCount
);

router.patch(
  '/read-all',
  authMiddleware,
  rateLimits.notification,
  notificationController.markAllAsRead
);

router.patch(
  '/:id/read',
  authMiddleware,
  rateLimits.notification,
  notificationController.markAsRead
);

module.exports = router;