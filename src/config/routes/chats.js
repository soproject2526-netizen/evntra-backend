const express = require('express');
const router = express.Router();
const chatController = require('../controllers/chatController');
const auth = require('../../middleware/requireAuth'); 
const rateLimits = require('../../middleware/rateLimits');

router.post('/start', auth, rateLimits.chat, chatController.startChat);
router.get('/:roomId/messages', auth, rateLimits.chat, chatController.getMessages);

module.exports = router;
