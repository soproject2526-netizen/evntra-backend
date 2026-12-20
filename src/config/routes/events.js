const express = require('express');
const router = express.Router();
const authOptional = require('../../middleware/authOptional');

let listEvents, getEventDetail;
try {
  const evCtrls = require('../controllers/eventsController');
  listEvents = evCtrls.listEvents;
} catch (e) {
  console.error('ERROR: eventsController require failed:', e.message);
}

try {
  const evDetail = require('../controllers/eventDetailController');
  getEventDetail = evDetail.getEventDetail;
} catch (e) {
  console.error('ERROR: eventDetailController require failed:', e.message);
}

// Public read-only event listing/detail (duplicate mount kept harmless).
router.get('/', authOptional, listEvents);
router.get('/:id', authOptional, getEventDetail);

module.exports = router;
