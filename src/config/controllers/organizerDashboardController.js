
const { Op, Sequelize } = require("sequelize");

const {
  Event,
  Order,
  City,
  User,
  Withdrawal,
} = require("../models");

const { getRuntimeStatus } = require("../../utils/eventRuntimeStatus");

const {
  getOrganizerWallet,
} = require("../../services/organizerWalletService");
const notificationService = require("../../services/notificationService");

// ============================================================
// COMMON HELPERS
// ============================================================

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

const getPagination = (query) => {
  const requestedPage = Number(query.page);
  const requestedLimit = Number(query.limit);

  const page =
    Number.isInteger(requestedPage) && requestedPage > 0
      ? Math.min(requestedPage, 10000)
      : DEFAULT_PAGE;

  const limit =
    Number.isInteger(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, MAX_LIMIT)
      : DEFAULT_LIMIT;

  return {
    page,
    limit,
    offset: (page - 1) * limit,
  };
};

// Actual database status:
// draft | published | cancelled
//
// Display status:
// DRAFT | UPCOMING | ACTIVE | COMPLETED | CANCELLED

const getDisplayEventStatus = (event) => {
  const databaseStatus = String(event.status || "").toLowerCase();

  if (databaseStatus === "draft") {
    return "DRAFT";
  }

  if (databaseStatus === "cancelled") {
    return "CANCELLED";
  }

  if (databaseStatus === "completed") {
    return "COMPLETED";
  }

  if (databaseStatus === "published") {
    const startTime = event.start_time;
    const endTime = event.end_time;

    if (!startTime || !endTime) {
      return "UNKNOWN";
    }

    const start = new Date(startTime);
    const end = new Date(endTime);

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      end < start
    ) {
      return "UNKNOWN";
    }

    return getRuntimeStatus(start, end);
  }

  return "UNKNOWN";
};

// ============================================================
// GET DASHBOARD OVERVIEW
// GET /api/organizer/dashboard/overview
// ============================================================

const auditLog = require("../../utils/auditLog");

exports.getDashboardOverview = async (req, res) => {
  try {
    const organizerId = req.user.id;

    const events = await Event.findAll({
      where: {
        organizer_id: organizerId,
      },
      attributes: [
        "id",
        "status",
        "start_time",
        "end_time",
        "capacity",
        "likes_count",
      ],
      raw: true,
    });

    const eventIds = events.map((event) => event.id);

    const eventCounts = {
      draft_events: 0,
      upcoming_events: 0,
      active_events: 0,
      completed_events: 0,
      cancelled_events: 0,
    };

    let totalCapacity = 0;
    let totalLikes = 0;

    for (const event of events) {
      const displayStatus = getDisplayEventStatus(event);

      if (displayStatus === "DRAFT") {
        eventCounts.draft_events++;
      } else if (displayStatus === "UPCOMING") {
        eventCounts.upcoming_events++;
      } else if (displayStatus === "ACTIVE") {
        eventCounts.active_events++;
      } else if (displayStatus === "COMPLETED") {
        eventCounts.completed_events++;
      } else if (displayStatus === "CANCELLED") {
        eventCounts.cancelled_events++;
      }

      totalCapacity += Number(event.capacity || 0);
      totalLikes += Number(event.likes_count || 0);
    }

    let totalBookings = 0;
    let totalRevenue = 0;

    if (eventIds.length > 0) {
      const bookingStats = await Order.findOne({
        attributes: [
          [
            Sequelize.fn("COUNT", Sequelize.col("id")),
            "total_bookings",
          ],
          [
            Sequelize.fn(
              "COALESCE",
              Sequelize.fn("SUM", Sequelize.col("total_price")),
              0,
            ),
            "total_revenue",
          ],
        ],
        where: {
          event_id: {
            [Op.in]: eventIds,
          },
          status: "PAID",
        },
        raw: true,
      });

      totalBookings = Number(bookingStats?.total_bookings || 0);
      totalRevenue = Number(bookingStats?.total_revenue || 0);
    }

    return res.status(200).json({
      success: true,
      data: {
        total_events: events.length,
        total_bookings: totalBookings,
        total_revenue: totalRevenue,
        total_likes: totalLikes,
        total_capacity: totalCapacity,

        ...eventCounts,
      },
    });
  } catch (error) {
    console.error("Organizer dashboard overview error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to load organizer dashboard overview",
    });
  }
};

// ============================================================
// GET ORGANIZER EVENTS
// GET /api/organizer/dashboard/events
// ============================================================

exports.getOrganizerEvents = async (req, res) => {
  try {
    const organizerId = req.user.id;

    const { page, limit, offset } = getPagination(req.query);

    const { rows: events, count } = await Event.findAndCountAll({
      where: {
        organizer_id: organizerId,
      },

      include: [
        {
          model: City,
          as: "city",
          attributes: ["id", "name"],
          required: false,
        },
      ],

      order: [["created_at", "DESC"]],

      limit,
      offset,
      distinct: true,
    });

    const eventIds = events.map((event) => event.id);

    const statsMap = {};

    if (eventIds.length > 0) {
      const stats = await Order.findAll({
        where: {
          event_id: {
            [Op.in]: eventIds,
          },
          status: "PAID",
        },

        attributes: [
          "event_id",

          [
            Sequelize.fn("COUNT", Sequelize.col("id")),
            "total_bookings",
          ],

          [
            Sequelize.fn("SUM", Sequelize.col("quantity")),
            "total_attendees",
          ],

          [
            Sequelize.fn("SUM", Sequelize.col("total_price")),
            "total_revenue",
          ],
        ],

        group: ["event_id"],
        raw: true,
      });

      for (const row of stats) {
        statsMap[row.event_id] = {
          total_bookings: Number(row.total_bookings || 0),
          total_attendees: Number(row.total_attendees || 0),
          total_revenue: Number(row.total_revenue || 0),
        };
      }
    }

    const eventData = events.map((event) => {
      const displayStatus = getDisplayEventStatus(event);

      const eventStats = statsMap[event.id] || {
        total_bookings: 0,
        total_attendees: 0,
        total_revenue: 0,
      };

      return {
        id: event.id,
        title: event.title,

        // Flutter display status
        status: displayStatus,

        // Original database status
        db_status: event.status,

        // Actual database datetime fields
        start_date: event.start_time,
        end_date: event.end_time,

        start_time: event.start_time,
        end_time: event.end_time,

        venue_name: event.venue_name || "—",
        city: event.city?.name || "—",

        total_bookings: eventStats.total_bookings,
        total_attendees: eventStats.total_attendees,
        total_revenue: eventStats.total_revenue,

        capacity: Number(event.capacity || 0),
        likes_count: Number(event.likes_count || 0),
        price: Number(event.price || 0),
        currency: event.currency || "INR",
        is_free: Boolean(event.is_free),
      };
    });

    return res.status(200).json({
      success: true,

      pagination: {
        total: count,
        page,
        limit,
        total_pages: Math.ceil(count / limit),
      },

      // Flutter currently reads data['data']
      data: eventData,
    });
  } catch (error) {
    console.error("Organizer events error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to load organizer events",
    });
  }
};

// ============================================================
// GET ORGANIZER BOOKINGS
// GET /api/organizer/dashboard/bookings
// ============================================================

exports.getOrganizerBookings = async (req, res) => {
  try {
    const organizerId = req.user.id;

    const { page, limit, offset } = getPagination(req.query);

    const { count, rows } = await Order.findAndCountAll({
      include: [
        {
          model: Event,
          as: "event",

          where: {
            organizer_id: organizerId,
          },

          attributes: [
            "id",
            "title",
          ],

          required: true,
        },
      ],

      order: [["created_at", "DESC"]],

      limit,
      offset,
      distinct: true,
    });

    const bookingData = rows.map((order) => ({
      id: order.id,
      event_id: order.event_id,
      event_title: order.event?.title || "",

      ticket_type: order.ticket_type,
      quantity: Number(order.quantity || 0),
      total_price: Number(order.total_price || 0),

      status: order.status,
      created_at: order.created_at,
    }));

    return res.status(200).json({
      success: true,

      pagination: {
        total: count,
        page,
        limit,
        total_pages: Math.ceil(count / limit),
      },

      data: bookingData,
    });
  } catch (error) {
    console.error("Organizer bookings error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to load organizer bookings",
    });
  }
};

// ============================================================
// GET BOOKINGS FOR A PARTICULAR EVENT
// GET /api/organizer/dashboard/event/:eventId/bookings
// ============================================================

exports.getEventBookings = async (req, res) => {
  try {
    const organizerId = req.user.id;
    const eventId = Number(req.params.eventId);

    if (!Number.isSafeInteger(eventId) || eventId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID",
      });
    }

    const eventRecord = await Event.findByPk(eventId, {
      attributes: ["id", "organizer_id"],
    });
    if (!eventRecord) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }
    if (Number(eventRecord.organizer_id) !== Number(organizerId)) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    const { page, limit, offset } = getPagination(req.query);

    const { count, rows } = await Order.findAndCountAll({
      where: {
        event_id: eventId,
      },

      include: [
        {
          model: Event,
          as: "event",

          attributes: [
            "id",
            "title",
            "venue_name",
            "organizer_id",
          ],

          where: {
            organizer_id: organizerId,
          },

          required: true,

          include: [
            {
              model: City,
              as: "city",
              attributes: ["id", "name"],
              required: false,
            },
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

          required: false,
        },
      ],

      order: [["created_at", "DESC"]],

      limit,
      offset,
      distinct: true,
    });

    const bookingData = rows.map((order) => ({
      id: order.id,
      event_id: order.event_id,

      event_title: order.event?.title || "",
      venue_name: order.event?.venue_name || null,
      city_name: order.event?.city?.name || null,

      customer_name: order.customer?.full_name || "",
      customer_email: order.customer?.email || "",

      ticket_type: order.ticket_type,
      quantity: Number(order.quantity || 0),
      total_price: Number(order.total_price || 0),

      status: order.status,
      created_at: order.created_at,
    }));

    return res.status(200).json({
      success: true,

      pagination: {
        total: count,
        page,
        limit,
        total_pages: Math.ceil(count / limit),
      },

      data: bookingData,
    });
  } catch (error) {
    console.error("Organizer event bookings error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to load event bookings",
    });
  }
};

// ============================================================
// GET ORGANIZER REVENUE
// GET /api/organizer/dashboard/revenue
// ============================================================

exports.getOrganizerRevenue = async (req, res) => {
  try {
    const organizerId = req.user.id;

    // Wallet service is the shared calculation source.
    const wallet = await getOrganizerWallet(organizerId);

    return res.status(200).json({
      success: true,

      data: {
        total_revenue: Number(wallet.total_revenue || 0),
        platform_fee: Number(wallet.platform_fee || 0),
        net_earnings: Number(wallet.net_earnings || 0),

        withdrawn_amount: Number(wallet.withdrawn_amount || 0),
        pending_amount: Number(wallet.pending_amount || 0),

        available_balance: Number(wallet.available_balance || 0),
      },
    });
  } catch (error) {
    console.error("Organizer revenue error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to load organizer revenue",
    });
  }
};

// ============================================================
// GET WITHDRAWALS SUMMARY
// GET /api/organizer/dashboard/withdrawals/summary
// ============================================================

exports.getWithdrawalsSummary = async (req, res) => {
  try {
    const organizerId = req.user.id;

    const result = await Withdrawal.findOne({
      where: {
        organizer_id: organizerId,
      },

      attributes: [
        [
          Sequelize.fn(
            "COALESCE",
            Sequelize.fn(
              "SUM",
              Sequelize.literal(
                "CASE WHEN status = 'approved' THEN amount ELSE 0 END",
              ),
            ),
            0,
          ),
          "withdrawn_amount",
        ],

        [
          Sequelize.fn(
            "COALESCE",
            Sequelize.fn(
              "SUM",
              Sequelize.literal(
                "CASE WHEN status = 'pending' THEN amount ELSE 0 END",
              ),
            ),
            0,
          ),
          "pending_amount",
        ],
      ],

      raw: true,
    });

    return res.status(200).json({
      success: true,

      data: {
        withdrawn_amount: Number(result?.withdrawn_amount || 0),
        pending_amount: Number(result?.pending_amount || 0),
      },
    });
  } catch (error) {
    console.error("Withdrawals summary error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to load withdrawals summary",
    });
  }
};

// ============================================================
// GET WITHDRAWAL HISTORY
// GET /api/organizer/dashboard/withdrawals
// ============================================================

exports.getWithdrawals = async (req, res) => {
  try {
    const withdrawals = await Withdrawal.findAll({
      where: {
        organizer_id: req.user.id,
      },

      order: [
        ["requested_at", "DESC"],
      ],
      limit: 500,
    });

    return res.status(200).json({
      success: true,
      data: withdrawals,
    });
  } catch (error) {
    console.error("Withdrawals list error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to load withdrawals",
    });
  }
};

// ============================================================
// CREATE WITHDRAWAL
// POST /api/organizer/dashboard/withdrawals
// ============================================================

// In-memory idempotency cache for withdrawal creation on this instance.
// A client may send an `Idempotency-Key` header (8-128 chars); repeated
// requests with the same key return the original response without creating
// a duplicate withdrawal or duplicate notification.
const withdrawalIdempotency = new Map();
const WITHDRAWAL_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_IDEMPOTENCY_ENTRIES = 5000;

function getIdempotencyEntry(key) {
  const entry = withdrawalIdempotency.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    withdrawalIdempotency.delete(key);
    return null;
  }
  return entry;
}

function setIdempotencyEntry(key, payload) {
  if (withdrawalIdempotency.size >= MAX_IDEMPOTENCY_ENTRIES) {
    const oldestKey = withdrawalIdempotency.keys().next().value;
    if (oldestKey) withdrawalIdempotency.delete(oldestKey);
  }
  withdrawalIdempotency.set(key, {
    expiresAt: Date.now() + WITHDRAWAL_IDEMPOTENCY_TTL_MS,
    pending: false,
    payload,
  });
}

exports.createWithdrawal = async (req, res) => {
  let transaction;
  let idempotencyKey = null;
  let rawIdempotencyKey = null;

  try {
    const organizerId = req.user.id;
    const rawAmount = req.body?.amount;

    const headerKey = req.headers["idempotency-key"];
    if (headerKey !== undefined) {
      if (
        typeof headerKey !== "string" ||
        headerKey.length < 8 ||
        headerKey.length > 128
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid Idempotency-Key header",
        });
      }
      rawIdempotencyKey = headerKey;
      idempotencyKey = `withdrawal:${organizerId}:${headerKey}`;
      const existing = getIdempotencyEntry(idempotencyKey);
      if (existing) {
        if (existing.pending) {
          return res.status(409).json({
            success: false,
            message: "A withdrawal request with this Idempotency-Key is already being processed",
          });
        }
        return res.status(201).json(existing.payload);
      }
      withdrawalIdempotency.set(idempotencyKey, {
        expiresAt: Date.now() + WITHDRAWAL_IDEMPOTENCY_TTL_MS,
        pending: true,
        payload: null,
      });
    }

    const amount = Number(rawAmount);

    // Validate amount.
    if (
      rawAmount === undefined ||
      rawAmount === null ||
      rawAmount === "" ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 100000000 ||
      !/^\d+(\.\d{1,2})?$/.test(String(rawAmount).trim())
    ) {
      if (idempotencyKey) withdrawalIdempotency.delete(idempotencyKey);
      return res.status(400).json({
        success: false,
        message: "Please provide a valid withdrawal amount with up to two decimal places",
      });
    }

    const normalizedAmount = Math.round((amount + Number.EPSILON) * 100) / 100;

    // Serialize withdrawal requests for the same organizer.
    // Locking the organizer row prevents two simultaneous requests
    // from both using the same available balance.
    transaction = await Withdrawal.sequelize.transaction();

    const organizer = await User.findByPk(organizerId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!organizer) {
      await transaction.rollback();
      transaction = null;
      if (idempotencyKey) withdrawalIdempotency.delete(idempotencyKey);

      return res.status(404).json({
        success: false,
        message: "Organizer account not found",
      });
    }

    // Read the latest wallet balance while holding the organizer lock.
    const wallet = await getOrganizerWallet(organizerId, {
      transaction,
    });

    const availableBalance =
      Math.round((Number(wallet.available_balance || 0) + Number.EPSILON) * 100) / 100;

    if (normalizedAmount > availableBalance) {
      await transaction.rollback();
      transaction = null;
      if (idempotencyKey) withdrawalIdempotency.delete(idempotencyKey);

      return res.status(400).json({
        success: false,
        message: "Insufficient available balance",
        data: {
          available_balance: availableBalance,
        },
      });
    }

    const withdrawal = await Withdrawal.create(
      {
        organizer_id: organizerId,
        amount: normalizedAmount,
        status: "pending",
        idempotency_key: rawIdempotencyKey,
      },
      {
        transaction,
      },
    );

    await transaction.commit();
    transaction = null;

    const responsePayload = {
      success: true,
      message: "Withdrawal request submitted successfully",
      data: withdrawal,
    };

    // Cache the successful response before notifying so retries never notify twice.
    if (idempotencyKey) setIdempotencyEntry(idempotencyKey, responsePayload);

    auditLog({
      actorId: organizerId,
      actorRole: "organizer",
      action: "WITHDRAWAL_REQUESTED",
      targetType: "WITHDRAWAL",
      targetId: withdrawal.id,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { amount: normalizedAmount },
    });

    await notificationService.notifySafely({
      userId: organizerId,
      type: notificationService.NOTIFICATION_TYPES.WITHDRAWAL_REQUESTED,
      title: "Withdrawal Requested",
      message: `Your withdrawal request of ₹${normalizedAmount.toFixed(2)} has been submitted and is pending review.`,
      referenceType: "WITHDRAWAL",
      referenceId: withdrawal.id,
    });

    return res.status(201).json(responsePayload);
  } catch (error) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error("Withdrawal rollback error:", rollbackError?.name || "Error");
      }
      transaction = null;
    }

    // Durable idempotency: a concurrent/retried request with the same key
    // lost the unique-key race. Return the already-created withdrawal.
    if
      (error?.name === "SequelizeUniqueConstraintError" &&
      rawIdempotencyKey &&
      req.user?.id
    ) {
      try {
        const existingWithdrawal = await Withdrawal.findOne({
          where: {
            organizer_id: req.user.id,
            idempotency_key: rawIdempotencyKey,
          },
        });

        if (existingWithdrawal) {
          const payload = {
            success: true,
            message: "Withdrawal request submitted successfully",
            data: existingWithdrawal,
          };
          if (idempotencyKey) setIdempotencyEntry(idempotencyKey, payload);
          return res.status(201).json(payload);
        }
      } catch (lookupError) {
        console.error("Withdrawal idempotency lookup failed:", lookupError?.name || "Error");
      }
    }

    if (idempotencyKey) withdrawalIdempotency.delete(idempotencyKey);

    console.error("Create withdrawal error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to create withdrawal request",
    });
  }
};

// ============================================================
// UPDATE EVENT PRICING
// PATCH /api/organizer/dashboard/events/:eventId/pricing
// ============================================================

function parseEventId(value) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parseIsFree(value) {
  return (
    value === true ||
    value === 1 ||
    value === "1" ||
    String(value).toLowerCase() === "true"
  );
}

exports.updateEventPricing = async (req, res) => {
  let transaction;

  try {
    const organizerId = req.user.id;
    const eventId = parseEventId(req.params.eventId);

    if (!eventId) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const { price, is_free, currency } = req.body || {};

    if (price === undefined && is_free === undefined) {
      return res.status(400).json({
        success: false,
        message: "Provide price or is_free to update event pricing.",
      });
    }

    const isFree = is_free !== undefined ? parseIsFree(is_free) : false;
    const rawPrice = isFree ? 0 : Number(price);

    if (
      !Number.isFinite(rawPrice) ||
      rawPrice < 0 ||
      rawPrice > 10000000
    ) {
      return res.status(400).json({
        success: false,
        message: "Price must be a valid amount between 0 and 10000000.",
      });
    }

    const priceRounded = Math.round((rawPrice + Number.EPSILON) * 100) / 100;
    const finalIsFree = isFree || priceRounded === 0;

    let currencyClean;
    if (currency !== undefined) {
      currencyClean = String(currency).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currencyClean)) {
        return res.status(400).json({
          success: false,
          message: "Invalid currency.",
        });
      }
    }

    transaction = await Event.sequelize.transaction();

    const event = await Event.findOne({
      where: {
        id: eventId,
        organizer_id: organizerId,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!event) {
      await transaction.rollback();
      transaction = null;
      return res.status(404).json({
        success: false,
        message: "Event not found.",
      });
    }

    const previous = {
      price: Number(event.price || 0),
      is_free: Boolean(event.is_free),
      currency: event.currency || "INR",
    };

    const updates = {
      price: finalIsFree ? 0 : priceRounded,
      is_free: finalIsFree,
    };
    if (currencyClean !== undefined) {
      updates.currency = currencyClean;
    }

    await event.update(updates, { transaction });
    await transaction.commit();
    transaction = null;

    auditLog({
      actorId: organizerId,
      actorRole: "organizer",
      action: "EVENT_PRICING_UPDATED",
      targetType: "EVENT",
      targetId: eventId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: {
        previous,
        updated: {
          price: Number(event.price || 0),
          is_free: Boolean(event.is_free),
          currency: event.currency || "INR",
        },
      },
    });

    return res.status(200).json({
      success: true,
      message: "Event pricing updated successfully.",
      data: {
        id: event.id,
        price: Number(event.price || 0),
        currency: event.currency || "INR",
        is_free: Boolean(event.is_free),
      },
    });
  } catch (error) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error("Event pricing rollback error:", rollbackError?.name || "Error");
      }
    }

    console.error("Update event pricing error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to update event pricing.",
    });
  }
};
