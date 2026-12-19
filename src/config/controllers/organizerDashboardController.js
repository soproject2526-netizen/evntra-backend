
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
      ? requestedPage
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
    console.error("Organizer dashboard overview error:", error);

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
    console.error("Organizer events error:", error);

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
    console.error("Organizer bookings error:", error);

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
    const eventId = req.params.eventId;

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
    console.error("Organizer event bookings error:", error);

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
    console.error("Organizer revenue error:", error);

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
    console.error("Withdrawals summary error:", error);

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
    });

    return res.status(200).json({
      success: true,
      data: withdrawals,
    });
  } catch (error) {
    console.error("Withdrawals list error:", error);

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

exports.createWithdrawal = async (req, res) => {
  let transaction;

  try {
    const organizerId = req.user.id;
    const rawAmount = req.body?.amount;

    const amount = Number(rawAmount);

    // Validate amount.
    if (
      rawAmount === undefined ||
      rawAmount === null ||
      rawAmount === "" ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !/^\d+(\.\d{1,2})?$/.test(String(rawAmount).trim())
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid withdrawal amount with up to two decimal places",
      });
    }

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

      return res.status(404).json({
        success: false,
        message: "Organizer account not found",
      });
    }

    // Read the latest wallet balance while holding the organizer lock.
    const wallet = await getOrganizerWallet(organizerId, {
      transaction,
    });

    const availableBalance = Number(wallet.available_balance || 0);

    if (amount > availableBalance) {
      await transaction.rollback();
      transaction = null;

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
        amount,
        status: "pending",
      },
      {
        transaction,
      },
    );

    await transaction.commit();
    transaction = null;

    await notificationService.notifySafely({
      userId: organizerId,
      type: notificationService.NOTIFICATION_TYPES.WITHDRAWAL_REQUESTED,
      title: "Withdrawal Requested",
      message: `Your withdrawal request of ₹${Number(amount).toFixed(2)} has been submitted and is pending review.`,
      referenceType: "WITHDRAWAL",
      referenceId: withdrawal.id,
    });

    return res.status(201).json({
      success: true,
      message: "Withdrawal request submitted successfully",
      data: withdrawal,
    });
  } catch (error) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        console.error("Withdrawal rollback error:", rollbackError);
      }
    }

    console.error("Create withdrawal error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create withdrawal request",
    });
  }
};
