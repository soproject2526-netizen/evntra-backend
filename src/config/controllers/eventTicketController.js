const { EventTicket, Event, sequelize } = require("../models");

const TICKET_TYPES = ["VIP", "GENERAL"];

function isOwnerOrAdmin(user, event) {
  if (!user || !event) return false;
  if (user.role === "admin") return true;
  return Number(event.organizer_id) === Number(user.id);
}

function parsePositiveNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parsePositiveInt(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * POST /api/event-tickets
 * Create ticket types for an event (owner organizer or admin only)
 */
async function createEventTickets(req, res, next) {
  const t = await sequelize.transaction();

  try {
    const { event_id, tickets } = req.body || {};

    const parsedEventId = parsePositiveInt(event_id);
    if (!parsedEventId || !Array.isArray(tickets) || tickets.length === 0 || tickets.length > 20) {
      await t.rollback();
      return res.status(400).json({
        message: "event_id and tickets array are required",
      });
    }

    const event = await Event.findByPk(parsedEventId, { transaction: t });
    if (!event) {
      await t.rollback();
      return res.status(404).json({ message: "Event not found" });
    }

    if (!isOwnerOrAdmin(req.user, event)) {
      await t.rollback();
      return res.status(403).json({ message: "Not allowed to manage tickets for this event" });
    }

    const normalized = [];

    for (const ticket of tickets) {
      if (!ticket || !TICKET_TYPES.includes(ticket.ticket_type)) {
        await t.rollback();
        return res.status(400).json({
          message: `Invalid ticket type. Allowed: ${TICKET_TYPES.join(", ")}`,
        });
      }

      const price = Number(ticket.price);
      const quantity = parsePositiveInt(ticket.quantity);

      if (!Number.isFinite(price) || price < 0 || quantity == null) {
        await t.rollback();
        return res.status(400).json({
          message: "Invalid ticket price or quantity",
        });
      }

      normalized.push({
        event_id: event.id,
        ticket_type: ticket.ticket_type,
        price,
        quantity,
      });
    }

    const createdTickets = await EventTicket.bulkCreate(normalized, { transaction: t });

    await t.commit();

    return res.status(201).json({
      message: "Event tickets created successfully",
      data: createdTickets,
    });
  } catch (err) {
    await t.rollback();
    return next(err);
  }
}

/**
 * GET /api/event-tickets/events/:eventId/tickets
 */
async function getEventTickets(req, res, next) {
  try {
    const eventId = parsePositiveInt(req.params.eventId);
    if (!eventId) {
      return res.status(400).json({ message: "Invalid eventId" });
    }

    const event = await Event.findByPk(eventId);
    if (!event) {
      return res.status(404).json({ message: "Event not found" });
    }

    const tickets = await EventTicket.findAll({
      where: { event_id: eventId },
      attributes: ["id", "ticket_type", "price", "quantity"],
      order: [["ticket_type", "ASC"]],
    });

    return res.json({
      event_id: eventId,
      data: tickets,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/event-tickets  (admin only)
 */
async function getAllEventTickets(req, res, next) {
  try {
    const tickets = await EventTicket.findAll({
      order: [["id", "DESC"]],
      limit: 500,
      include: [
        {
          model: Event,
          as: "event",
          attributes: ["id", "title", "start_time"],
        },
      ],
    });

    return res.json({
      total: tickets.length,
      data: tickets,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/event-tickets/:id
 */
async function updateEventTicket(req, res, next) {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ message: "Invalid ticket id" });
    }
    const { price, quantity } = req.body || {};

    const ticket = await EventTicket.findByPk(id);
    if (!ticket) {
      return res.status(404).json({ message: "Ticket not found" });
    }

    const event = await Event.findByPk(ticket.event_id);
    if (!isOwnerOrAdmin(req.user, event)) {
      return res.status(403).json({ message: "Not allowed to update this ticket" });
    }

    const updates = {};
    if (price !== undefined) {
      const p = Number(price);
      if (!Number.isFinite(p) || p < 0) {
        return res.status(400).json({ message: "Invalid price" });
      }
      updates.price = p;
    }
    if (quantity !== undefined) {
      const q = parsePositiveInt(quantity);
      if (q == null) {
        return res.status(400).json({ message: "Invalid quantity" });
      }
      updates.quantity = q;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "Nothing to update" });
    }

    await ticket.update(updates);

    return res.json({
      message: "Ticket updated successfully",
      data: ticket,
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/event-tickets/:id
 */
async function deleteEventTicket(req, res, next) {
  try {
    const id = parsePositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ message: "Invalid ticket id" });
    }

    const ticket = await EventTicket.findByPk(id);
    if (!ticket) {
      return res.status(404).json({ message: "Ticket not found" });
    }

    const event = await Event.findByPk(ticket.event_id);
    if (!isOwnerOrAdmin(req.user, event)) {
      return res.status(403).json({ message: "Not allowed to delete this ticket" });
    }

    await ticket.destroy();

    return res.json({
      message: "Ticket deleted successfully",
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createEventTickets,
  getEventTickets,
  getAllEventTickets,
  updateEventTicket,
  deleteEventTicket,
};
