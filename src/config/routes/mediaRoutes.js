// src/routes/mediaRoutes.js
const express = require('express');
const router = express.Router();
const { signS3, completeMedia } = require('../controllers/mediaController');
const requireAuth = require('../../middleware/requireAuth');
const rateLimits = require('../../middleware/rateLimits');

router.post('/sign-s3', requireAuth, rateLimits.mediaUpload, signS3);
router.post('/events/:id/media/complete', requireAuth, rateLimits.mediaUpload, completeMedia);

module.exports = router;
