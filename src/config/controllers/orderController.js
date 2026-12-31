// src/controllers/orderController.js

const {
  Order,
  Event,
  EventTicket,
  User,
  Payment,
  sequelize,
} = require("../models");

const { TICKET_TYPES } = require("../enums");

/**
 * POST /api/orders
 *
 * Creates an order using prices controlled by the backend.
 *
 * IMPORTANT:
 * customer_id always comes from req.user.id.
 * The client must never be allowed to choose the customer.
 */
function parseStrictPositiveInt(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const n = Number(value.trim());
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }
  return null;
}

async function createOrder(req, res, next) {
  const transaction = await sequelize.transaction();

  try {
    const event_id = parseStrictPositiveInt(req.body?.event_id);
    const { ticket_type, quantity } = req.body || {};

    const customer_id = req.user?.id;

    if (!customer_id) {
      await transaction.rollback();

      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!event_id || !ticket_type || quantity === undefined) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "event_id, ticket_type and quantity are required",
      });
    }

    const qty = parseStrictPositiveInt(quantity);
    const MAX_TICKETS_PER_ORDER = Math.min(
      25,
      Math.max(1, parseInt(process.env.MAX_TICKETS_PER_ORDER || "10", 10) || 10)
    );

    if (!qty || qty > MAX_TICKETS_PER_ORDER) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: `Quantity must be a positive integer up to ${MAX_TICKETS_PER_ORDER}`,
      });
    }

    if (!TICKET_TYPES.includes(ticket_type)) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: `Invalid ticket type. Allowed: ${TICKET_TYPES.join(", ")}`,
      });
    }

    /*
     * Lock the event row so that the event and its ticket
     * information are read consistently inside the transaction.
     */
    const event = await Event.findByPk(event_id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!event) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    if (event.status !== "published") {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "This event is not available for booking",
      });
    }

    // Organizers cannot book their own event.
    if (Number(event.organizer_id) === Number(customer_id)) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "You cannot book your own event",
      });
    }

    // Cap unpaid bookings per customer per event to reduce inventory hoarding.
    const pendingOrders = await Order.count({
      where: {
        customer_id,
        event_id,
        status: "PENDING",
      },
      transaction,
    });

    if (pendingOrders >= 5) {
      await transaction.rollback();

      return res.status(429).json({
        success: false,
        message: "Too many unpaid bookings for this event. Please complete or wait before retrying.",
      });
    }

    /*
     * Find and lock the requested ticket type.
     */
    const ticket = await EventTicket.findOne({
      where: {
        event_id,
        ticket_type,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!ticket) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "Ticket type not found for this event",
      });
    }

    if (ticket.quantity < qty) {
      await transaction.rollback();

      return res.status(400).json({
        success: false,
        message: "Not enough tickets available",
      });
    }

    /*
     * IMPORTANT:
     * Prices come only from the database.
     *
     * The client no longer sends event_price.
     */
    const ticketPrice = Number(ticket.price);
    const eventPrice = Number(event.price || 0);

    if (!Number.isFinite(ticketPrice) || ticketPrice < 0) {
      await transaction.rollback();

      return res.status(500).json({
        success: false,
        message: "Invalid ticket price configured for this event",
      });
    }

    if (!Number.isFinite(eventPrice) || eventPrice < 0) {
      await transaction.rollback();

      return res.status(500).json({
        success: false,
        message: "Invalid event price configured",
      });
    }

    /*
     * Preserve the existing Eventra pricing rule:
     *
     * total = (ticket price + event base price) × quantity
     */
    const pricePerTicket = Number((ticketPrice + eventPrice).toFixed(2));

    const totalPrice = Number(
      (pricePerTicket * qty).toFixed(2)
    );

    if (!Number.isFinite(totalPrice) || totalPrice < 0) {
      await transaction.rollback();

      return res.status(500).json({
        success: false,
        message: "Unable to calculate order amount",
      });
    }

    /*
     * Create the order.
     */
    const order = await Order.create(
      {
        customer_id,
        event_id,
        ticket_type,
        quantity: qty,
        price_per_ticket: pricePerTicket,
        total_price: totalPrice,
        status: "PENDING",
      },
      {
        transaction,
      }
    );

    /*
     * Reserve the requested ticket quantity.
     *
     * NOTE:
     * The current schema has no reservation expiry mechanism.
     * We therefore keep the existing inventory model for now.
     * Payment expiry/release should be added as a separate controlled
     * phase before high-volume production usage.
     */
    ticket.quantity -= qty;

    await ticket.save({
      transaction,
    });

    await transaction.commit();

    return res.status(201).json({
      success: true,
      message: "Order created successfully",
      data: {
        order_id: order.id,
        event_id: event.id,
        quantity: qty,
        ticket_type,
        price_per_ticket: pricePerTicket,
        total_price: totalPrice,
        order_status: order.status,
      },
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      console.error("Order rollback error:", rollbackError?.name || "Error");
    }

    console.error("Create Order Error:", error?.name || "Error");

    return next(error);
  }
}


/**
 * GET /api/orders
 *
 * Returns all orders.
 *
 * This endpoint should eventually be admin-only.
 * Authentication is required by the route.
 */
async function getAllOrders(req, res, next) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = (page - 1) * limit;

    const orders = await Order.findAll({
      order: [["id", "DESC"]],
      limit,
      offset,

      include: [
        {
          model: Event,
          as: "event",
          attributes: [
            "id",
            "title",
            "start_time",
            "end_time",
            "venue_name",
          ],
        },

        {
          model: User,
          as: "customer",
          attributes: [
            "id",
            "full_name",
            "email",
          ],
        },

        {
          model: Payment,
          as: "payments",
          attributes: [
            "id",
            "amount",
            "currency",
            "payment_method",
            "payment_sub_method",
            "status",
            "gateway_order_id",
            "gateway_payment_id",
            "transaction_id",
            "created_at",
          ],
        },
      ],
    });

    return res.json({
      success: true,
      total: orders.length,
      data: orders,
    });
  } catch (error) {
    console.error("Get All Orders Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to fetch orders",
    });
  }
}


/**
 * GET /api/orders/bookings
 *
 * Returns only the authenticated user's orders.
 */
async function getUserBookings(req, res, next) {
  try {
    const customer_id = req.user?.id;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const offset = (page - 1) * limit;

    const bookings = await Order.findAll({
      where: {
        customer_id,
      },

      order: [["id", "DESC"]],
      limit,
      offset,

      include: [
        {
          model: Event,
          as: "event",
          attributes: [
            "id",
            "title",
            "description",
            "start_time",
            "end_time",
            "venue_name",
            "address",
            "price",
            "currency",
          ],
        },

        {
          model: Payment,
          as: "payments",
          attributes: [
            "id",
            "amount",
            "currency",
            "payment_method",
            "payment_sub_method",
            "status",
            "gateway_payment_id",
            "transaction_id",
            "created_at",
          ],
          separate: true,
          order: [["id", "DESC"]],
        },
      ],
    });

    return res.json({
      success: true,
      message: "Fetched all booked events successfully",
      count: bookings.length,
      data: bookings,
    });
  } catch (error) {
    console.error("Get User Bookings Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Error fetching booked events",
    });
  }
}


/**
 * GET /api/orders/bookings/:orderId
 *
 * Returns one booking belonging to the authenticated user.
 *
 * IMPORTANT:
 * The authenticated user's ID is taken from req.user.id.
 * The client cannot choose which customer owns the booking.
 *
 * Security rule:
 *
 * order.id = requested orderId
 * AND
 * order.customer_id = authenticated user ID
 *
 * Therefore a user cannot access another user's booking
 * by changing the orderId.
 */
async function getUserBookingById(req, res, next) {
  try {
    const customer_id = req.user?.id;
    const { orderId } = req.params;

    if (!customer_id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    if (!orderId) {
      return res.status(400).json({
        success: false,
        message: "Order ID is required",
      });
    }

    const parsedOrderId = Number(orderId);

    if (!Number.isInteger(parsedOrderId) || parsedOrderId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const booking = await Order.findOne({
      where: {
        id: parsedOrderId,
        customer_id,
      },

      include: [
        {
          model: Event,
          as: "event",
          attributes: [
            "id",
            "title",
            "description",
            "start_time",
            "end_time",
            "venue_name",
            "address",
            "price",
            "currency",
          ],
        },

        {
          model: Payment,
          as: "payments",
          attributes: [
            "id",
            "amount",
            "currency",
            "payment_method",
            "payment_sub_method",
            "status",
            "gateway_payment_id",
            "transaction_id",
            "created_at",
          ],
          separate: true,
          order: [["id", "DESC"]],
        },
      ],
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    return res.json({
      success: true,
      message: "Booking fetched successfully",
      data: booking,
    });
  } catch (error) {
    console.error("Get User Booking By ID Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Error fetching booking",
    });
  }
}


module.exports = {
  createOrder,
  getAllOrders,
  getUserBookings,
  getUserBookingById,
};