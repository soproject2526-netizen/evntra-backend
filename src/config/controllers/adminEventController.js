
const { Op } = require("sequelize");

const {
  Event,
  Order,
  Review,
  User,
  EventMedia,
} = require("../models");
const notificationService = require("../../services/notificationService");

// ============================================================
// CONSTANTS
// ============================================================

const ALLOWED_EVENT_STATUSES = [
  "draft",
  "published",
  "cancelled",
  "completed",
];

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;


// ============================================================
// HELPER: VALIDATE POSITIVE INTEGER
// ============================================================

function parsePositiveInteger(value) {
  const parsed = Number(value);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed <= 0
  ) {
    return null;
  }

  return parsed;
}


// ============================================================
// HELPER: EVENT ASSOCIATIONS
// ============================================================

function getEventIncludes() {
  return [
    {
      model: User,
      as: "organizer",
      attributes: [
        "id",
        "first_name",
        "last_name",
        "full_name",
        "email",
        "role",
      ],
      required: false,
    },
    {
      model: EventMedia,
      as: "media",
      attributes: [
        "id",
        "event_id",
        "media_type",
        "url",
        "order_index",
        "width",
        "height",
        "duration_seconds",
        "original_filename",
        "storage_filename",
      ],
      required: false,
    },
  ];
}


// ============================================================
// 1. GET ALL EVENTS
// GET /api/admin/events
// ============================================================

async function getEvents(req, res, next) {
  try {
    let page = Number(req.query.page || DEFAULT_PAGE);
    let limit = Number(req.query.limit || DEFAULT_LIMIT);

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 10000
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid page number.",
      });
    }

    if (
      !Number.isSafeInteger(limit) ||
      limit < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid page limit.",
      });
    }

    limit = Math.min(limit, MAX_LIMIT);

    const offset = (page - 1) * limit;

    const where = {};

    // --------------------------------------------------------
    // SEARCH BY TITLE OR DESCRIPTION
    // --------------------------------------------------------

    const search = String(req.query.search || "").trim();

    if (search.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Search text cannot exceed 100 characters.",
      });
    }

    if (search) {
      const escapedSearch = search.replace(/[\\%_]/g, "\\$&");
      where[Op.or] = [
        {
          title: {
            [Op.like]: `%${escapedSearch}%`,
          },
        },
        {
          description: {
            [Op.like]: `%${escapedSearch}%`,
          },
        },
      ];
    }

    // --------------------------------------------------------
    // FILTER BY EVENT STATUS
    // --------------------------------------------------------

    if (req.query.status !== undefined) {
      const status = String(req.query.status)
        .trim()
        .toLowerCase();

      if (!ALLOWED_EVENT_STATUSES.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid event status.",
          allowed_statuses: ALLOWED_EVENT_STATUSES,
        });
      }

      where.status = status;
    }

    // --------------------------------------------------------
    // FILTER BY CITY
    // --------------------------------------------------------

    if (req.query.city_id !== undefined) {
      const cityId = parsePositiveInteger(req.query.city_id);

      if (!cityId) {
        return res.status(400).json({
          success: false,
          message: "Invalid city_id.",
        });
      }

      where.city_id = cityId;
    }

    // --------------------------------------------------------
    // FILTER BY ORGANIZER
    // --------------------------------------------------------

    if (req.query.organizer_id !== undefined) {
      const organizerId = parsePositiveInteger(
        req.query.organizer_id
      );

      if (!organizerId) {
        return res.status(400).json({
          success: false,
          message: "Invalid organizer_id.",
        });
      }

      where.organizer_id = organizerId;
    }

    // --------------------------------------------------------
    // FETCH EVENTS
    // --------------------------------------------------------

    const result = await Event.findAndCountAll({
      where,

      attributes: [
        "id",
        "organizer_id",
        "category_id",
        "title",
        "description",
        "city_id",
        "venue_name",
        "address",
        "lat",
        "lng",
        "price",
        "currency",
        "is_free",
        "capacity",
        "start_time",
        "end_time",
        "status",
        "comments_count",
        "createdAt",
        "updatedAt",
      ],

      include: getEventIncludes(),

      order: [
        ["createdAt", "DESC"],
        ["id", "DESC"],
      ],

      limit,
      offset,

      distinct: true,
    });

    const total = result.count;
    const totalPages = Math.ceil(total / limit);

    return res.status(200).json({
      success: true,
      message: "Events fetched successfully.",

      data: result.rows,

      pagination: {
        total,
        page,
        limit,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    });

  } catch (error) {
    return next(error);
  }
}


// ============================================================
// 2. GET EVENT DETAILS
// GET /api/admin/events/:id
// ============================================================

async function getEventDetails(req, res, next) {
  try {
    const eventId = parsePositiveInteger(req.params.id);

    if (!eventId) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const event = await Event.findByPk(eventId, {
      attributes: [
        "id",
        "organizer_id",
        "category_id",
        "title",
        "description",
        "city_id",
        "venue_name",
        "address",
        "lat",
        "lng",
        "price",
        "currency",
        "is_free",
        "capacity",
        "start_time",
        "end_time",
        "status",
        "comments_count",
        "createdAt",
        "updatedAt",
      ],

      include: getEventIncludes(),
    });

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found.",
      });
    }

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "EVENT_DETAILS_VIEWED",
      targetType: "EVENT",
      targetId: eventId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
    });

    return res.status(200).json({
      success: true,
      message: "Event details fetched successfully.",
      data: event,
    });

  } catch (error) {
    return next(error);
  }
}


// ============================================================
// 3. UPDATE EVENT STATUS
// PATCH /api/admin/events/:id/status
// ============================================================

const auditLog = require("../../utils/auditLog");

async function updateEventStatus(req, res, next) {
  let transaction;

  try {
    const eventId = parsePositiveInteger(req.params.id);

    if (!eventId) {
      return res.status(400).json({
        success: false,
        message: "Invalid event ID.",
      });
    }

    const status = String(req.body.status || "")
      .trim()
      .toLowerCase();

    if (!ALLOWED_EVENT_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid event status.",
        allowed_statuses: ALLOWED_EVENT_STATUSES,
      });
    }

    transaction = await Event.sequelize.transaction();

    const event = await Event.findByPk(eventId, {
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

    if (event.status === status) {
      await transaction.rollback();
      transaction = null;

      return res.status(200).json({
        success: true,
        message: "Event already has the requested status.",
        data: {
          id: event.id,
          status: event.status,
        },
      });
    }

    const previousStatus = event.status;

    await event.update(
      {
        status,
      },
      {
        transaction,
      }
    );

    await transaction.commit();
    transaction = null;

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "EVENT_STATUS_UPDATED",
      targetType: "EVENT",
      targetId: eventId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { previous_status: previousStatus, new_status: status },
    });

    // Notify affected users after the status change is committed.
    try {
      const types = notificationService.NOTIFICATION_TYPES;
      const eventTitle = event.title || "your event";
      const notifications = [];

      if (status === "cancelled" || status === "completed") {
        const paidOrders = await Order.findAll({
          where: { event_id: eventId, status: "PAID" },
          attributes: ["id", "customer_id"],
        });

        if (status === "cancelled") {
          notifications.push({
            userId: event.organizer_id,
            type: types.EVENT_CANCELLED,
            title: "Event Cancelled",
            message: `Your event "${eventTitle}" has been cancelled.`,
            referenceType: "EVENT",
            referenceId: eventId,
          });

          paidOrders.forEach((order) => {
            notifications.push({
              userId: order.customer_id,
              type: types.BOOKING_CANCELLED,
              title: "Booking Cancelled",
              message: `Your booking for "${eventTitle}" was cancelled because the event was cancelled.`,
              referenceType: "BOOKING",
              referenceId: order.id,
            });
          });
        } else {
          paidOrders.forEach((order) => {
            notifications.push({
              userId: order.customer_id,
              type: types.BOOKING_COMPLETED,
              title: "Booking Completed",
              message: `Your booking for "${eventTitle}" is complete. Thank you for attending!`,
              referenceType: "BOOKING",
              referenceId: order.id,
            });
          });

          const customerIds = [
            ...new Set(paidOrders.map((order) => Number(order.customer_id))),
          ];

          if (customerIds.length > 0) {
            const existingReviews = await Review.findAll({
              where: {
                event_id: eventId,
                user_id: { [Op.in]: customerIds },
              },
              attributes: ["user_id"],
            });
            const reviewedIds = new Set(
              existingReviews.map((review) => Number(review.user_id))
            );

            customerIds.forEach((userId) => {
              if (reviewedIds.has(userId)) return;
              notifications.push({
                userId,
                type: types.REVIEW_REQUEST,
                title: "Share Your Feedback",
                message: `How was "${eventTitle}"? Leave a review to help others discover great events.`,
                referenceType: "EVENT",
                referenceId: eventId,
              });
            });
          }
        }
      } else if (status === "published" || status === "draft") {
        notifications.push({
          userId: event.organizer_id,
          type: types.EVENT_UPDATED,
          title: "Event Status Updated",
          message: `Your event "${eventTitle}" is now ${status}.`,
          referenceType: "EVENT",
          referenceId: eventId,
        });
      }

      await notificationService.notifyManySafely(notifications);
    } catch (notificationError) {
      console.error(
        "Event status notifications failed:",
        notificationError.message || notificationError
      );
    }

    return res.status(200).json({
      success: true,
      message: "Event status updated successfully.",
      data: {
        id: event.id,
        status: event.status,
      },
    });

  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }

    return next(error);
  }
}


// ============================================================
// EXPORT CONTROLLER FUNCTIONS
// ============================================================

module.exports = {
  getEvents,
  getEventDetails,
  updateEventStatus,
};
