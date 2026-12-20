const express = require("express");
const router = express.Router();

const {
  createEventTickets,
  getEventTickets,
  getAllEventTickets,
  updateEventTicket,
  deleteEventTicket,
} = require("../controllers/eventTicketController");

const requireAuth = require("../../middleware/requireAuth");
const adminOnly = require("../../middleware/adminOnly");

// Organizer creates ticket types for their own event (checked in controller).
router.post("/", requireAuth, createEventTickets);

// Public: tickets for an event
router.get("/events/:eventId/tickets", getEventTickets);

// Admin - all tickets
router.get("/", requireAuth, adminOnly, getAllEventTickets);

// Organizer updates ticket (ownership checked in controller)
router.put("/:id", requireAuth, updateEventTicket);

// Organizer deletes ticket (ownership checked in controller)
router.delete("/:id", requireAuth, deleteEventTicket);

module.exports = router;
