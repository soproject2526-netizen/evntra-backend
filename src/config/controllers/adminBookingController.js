// src/config/controllers/adminBookingController.js

const { Op } = require("sequelize");
const auditLog = require("../../utils/auditLog");

const {
  Order,
  Event,
  User,
  Payment,
} = require("../models");

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

const ORDER_STATUSES = ["PENDING", "PAID", "FAILED"];
const PAYMENT_STATUSES = ["PENDING", "SUCCESS", "FAILED"];

/**
 * Converts a query value into a positive integer.
 * Returns null when the value is invalid.
 */
function parsePositiveInteger(value) {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }

  return parsed;
}

/**
 * GET /api/admin/bookings
 *
 * Admin-only booking list.
 *
 * Optional query parameters:
 * page, limit, search, status, payment_status,
 * event_id, customer_id
 */
async function getBookings(req, res, next) {
  try {
    const pageValue = req.query.page;
    const limitValue = req.query.limit;

    const page =
      pageValue === undefined
        ? DEFAULT_PAGE
        : parsePositiveInteger(pageValue);

    const requestedLimit =
      limitValue === undefined
        ? DEFAULT_LIMIT
        : parsePositiveInteger(limitValue);

    if (!page || !requestedLimit || page > 10000) {
      return res.status(400).json({
        success: false,
        message: "Page and limit must be positive integers",
      });
    }

    const limit = Math.min(requestedLimit, MAX_LIMIT);
    const offset = (page - 1) * limit;

    if (!Number.isSafeInteger(offset)) {
      return res.status(400).json({
        success: false,
        message: "Invalid pagination values",
      });
    }

    const {
      search,
      status,
      payment_status,
      event_id,
      customer_id,
    } = req.query;

    const where = {};
    const andConditions = [];

    // Filter by order status.
    if (status !== undefined && status !== "") {
      if (!ORDER_STATUSES.includes(status)) {
        return res.status(400).json({
          success: false,
          message: `Invalid order status. Allowed: ${ORDER_STATUSES.join(", ")}`,
        });
      }

      where.status = status;
    }

    // Filter by event ID.
    if (event_id !== undefined && event_id !== "") {
      const parsedEventId = parsePositiveInteger(event_id);

      if (!parsedEventId) {
        return res.status(400).json({
          success: false,
          message: "Invalid event_id",
        });
      }

      where.event_id = parsedEventId;
    }

    // Filter by customer ID.
    if (customer_id !== undefined && customer_id !== "") {
      const parsedCustomerId =
        parsePositiveInteger(customer_id);

      if (!parsedCustomerId) {
        return res.status(400).json({
          success: false,
          message: "Invalid customer_id",
        });
      }

      where.customer_id = parsedCustomerId;
    }

    // Search by event title or customer details.
    if (search !== undefined && search !== "") {
      const searchText = String(search).trim();

      if (searchText.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Search text cannot exceed 100 characters",
        });
      }

      if (searchText) {
        const escapedSearch = searchText.replace(/[\\%_]/g, "\\$&");
        const searchPattern = `%${escapedSearch}%`;

        andConditions.push({
          [Op.or]: [
            {
              "$event.title$": {
                [Op.like]: searchPattern,
              },
            },
            {
              "$customer.full_name$": {
                [Op.like]: searchPattern,
              },
            },
            {
              "$customer.first_name$": {
                [Op.like]: searchPattern,
              },
            },
            {
              "$customer.last_name$": {
                [Op.like]: searchPattern,
              },
            },
            {
              "$customer.email$": {
                [Op.like]: searchPattern,
              },
            },
          ],
        });
      }
    }

    if (andConditions.length > 0) {
      where[Op.and] = andConditions;
    }

    // Optional payment status filter.
    const paymentInclude = {
      model: Payment,
      as: "payments",
      attributes: [
        "id",
        "order_id",
        "amount",
        "currency",
        "payment_method",
        "payment_sub_method",
        "status",
        "gateway_order_id",
        "gateway_payment_id",
        "transaction_id",
        "failure_reason",
        "created_at",
        "updated_at",
      ],
      required: false,
    };

    if (payment_status !== undefined && payment_status !== "") {
      if (!PAYMENT_STATUSES.includes(payment_status)) {
        return res.status(400).json({
          success: false,
          message: `Invalid payment status. Allowed: ${PAYMENT_STATUSES.join(", ")}`,
        });
      }

      paymentInclude.where = {
        status: payment_status,
      };

      paymentInclude.required = true;
    }

    const result = await Order.findAndCountAll({
      where,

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
            "address",
            "status",
          ],
          required: false,
        },
        {
          model: User,
          as: "customer",
          attributes: [
            "id",
            "first_name",
            "last_name",
            "full_name",
            "email",
            "phone",
          ],
          required: false,
        },
        paymentInclude,
      ],

      order: [
        ["created_at", "DESC"],
        ["id", "DESC"],
      ],

      limit,
      offset,

      distinct: true,
      col: "id",
    });

    return res.status(200).json({
      success: true,
      message: "Bookings fetched successfully",

      pagination: {
        total: result.count,
        page,
        limit,
        totalPages: Math.ceil(result.count / limit),
      },

      data: result.rows,
    });
  } catch (error) {
    console.error("Admin Get Bookings Error:", error?.name || "Error");
    return next(error);
  }
}


/**
 * GET /api/admin/bookings/:id
 *
 * Admin-only details for one booking.
 */
async function getBookingDetails(req, res, next) {
  try {
    const bookingId = parsePositiveInteger(req.params.id);

    if (!bookingId) {
      return res.status(400).json({
        success: false,
        message: "Invalid booking ID",
      });
    }

    const booking = await Order.findByPk(bookingId, {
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
            "status",
          ],
          required: false,
        },
        {
          model: User,
          as: "customer",
          attributes: [
            "id",
            "first_name",
            "last_name",
            "full_name",
            "email",
            "phone",
          ],
          required: false,
        },
        {
          model: Payment,
          as: "payments",
          attributes: [
            "id",
            "order_id",
            "amount",
            "currency",
            "payment_method",
            "payment_sub_method",
            "status",
            "gateway_order_id",
            "gateway_payment_id",
            "transaction_id",
            "failure_reason",
            "created_at",
            "updated_at",
          ],
          required: false,
        },
      ],
    });

    if (!booking) {
      return res.status(404).json({
        success: false,
        message: "Booking not found",
      });
    }

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "BOOKING_DETAILS_VIEWED",
      targetType: "BOOKING",
      targetId: bookingId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
    });

    return res.status(200).json({
      success: true,
      message: "Booking details fetched successfully",
      data: booking,
    });
  } catch (error) {
    console.error("Admin get booking details error:", error?.name || "Error");
    return next(error);
  }
}


module.exports = {
  getBookings,
  getBookingDetails,
};