const express = require('express');
const router = express.Router();

const organizerBusinessController = require('../../controllers/organizerBusinessController');
const requireAuth = require('../../../middleware/requireAuth');

// Organizer must be authenticated; ownership of :organizerId is checked in the controller.
router.post('/:organizerId/business-info', requireAuth, organizerBusinessController.upsertBusinessInfo);
router.get('/:organizerId/business-info', requireAuth, organizerBusinessController.getBusinessInfo);

module.exports = router;
