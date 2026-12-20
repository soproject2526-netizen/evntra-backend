// src/routes/interactionRoutes.js
const express = require('express');
const router = express.Router();
const auth = require('../../middleware/requireAuth');
const rateLimits = require('../../middleware/rateLimits');
// create requireAuth to enforce login
const {
  toggleLike,
  toggleFavorite,
  logShare,
  listComments,
  createComment
} = require('../controllers/interactionController');

router.post('/:id/like', auth, rateLimits.interaction, toggleLike);
router.post('/:id/favorite', auth, rateLimits.interaction, toggleFavorite);
router.post('/:id/share', rateLimits.share, logShare);

router.get('/:id/comments', rateLimits.interaction, listComments);
router.post('/:id/comments', auth, rateLimits.comment, createComment);

module.exports = router;
