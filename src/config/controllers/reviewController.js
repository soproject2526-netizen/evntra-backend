const { Review, Event, User, Order, sequelize } = require("../models");
const notificationService = require("../../services/notificationService");

// ✅ CREATE REVIEW
async function createReview(req, res) {
  let transaction;

  try {
    const user_id = req.user.id;
    const { event_id, rating, comment } = req.body || {};

    const eventId = Number(event_id);
    const ratingNum = Number(rating);

    if (!Number.isSafeInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid event_id" });
    }

    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return res.status(400).json({
        success: false,
        message: "Rating must be an integer between 1-5",
      });
    }

    if (typeof comment !== "string" || !comment.trim()) {
      return res.status(400).json({ success: false, message: "Comment is required" });
    }

    const cleanComment = comment.trim().slice(0, 1000);

    transaction = await sequelize.transaction();

    const event = await Event.findByPk(eventId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!event) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: "Event not found" });
    }

    // Only customers with a PAID booking can review the event.
    const paidOrder = await Order.findOne({
      where: { customer_id: user_id, event_id: eventId, status: "PAID" },
      attributes: ["id"],
      transaction,
    });

    if (!paidOrder) {
      await transaction.rollback();
      return res.status(403).json({
        success: false,
        message: "Only customers with a paid booking can review this event",
      });
    }

    const existing = await Review.findOne({
      where: { user_id, event_id: eventId },
      attributes: ["id"],
      transaction,
    });

    if (existing) {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: "You already reviewed this event",
      });
    }

    const review = await Review.create(
      {
        user_id,
        event_id: eventId,
        organizer_id: event.organizer_id,
        rating: ratingNum,
        comment: cleanComment,
      },
      { transaction },
    );

    const currentTotal = Number(event.total_reviews || 0);
    const currentAvg = Number(event.average_rating || 0);
    const newTotal = currentTotal + 1;
    const newAverage = (currentAvg * currentTotal + ratingNum) / newTotal;

    await event.update(
      {
        total_reviews: newTotal,
        average_rating: newAverage,
      },
      { transaction },
    );

    await transaction.commit();
    transaction = null;

    try {
      const reviewer = await User.findByPk(user_id, {
        attributes: ["id", "full_name"],
      });
      const reviewerName = reviewer?.full_name || "A customer";
      await notificationService.notifySafely({
        userId: event.organizer_id,
        type: notificationService.NOTIFICATION_TYPES.REVIEW_RECEIVED,
        title: "New Review Received",
        message: `${reviewerName} rated "${event.title}" ${ratingNum}/5. ${cleanComment.slice(0, 200)}`,
        referenceType: "EVENT",
        referenceId: event.id,
      });
    } catch (notificationError) {
      console.error("Review notification failed:", notificationError?.name || "Error");
    }

    return res.status(201).json({
      success: true,
      message: "Review submitted successfully",
      review,
    });
  } catch (error) {
    if (transaction) {
      try {
        await transaction.rollback();
      } catch (e) {
        // ignore rollback failure
      }
    }

    if (error?.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({
        success: false,
        message: "You already reviewed this event",
      });
    }

    console.error("REVIEW ERROR:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to create review",
    });
  }
}

// ✅ GET EVENT REVIEWS
async function getEventReviews(req, res) {
  try {
    const eventId = Number(req.params.eventId);

    if (!Number.isSafeInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ success: false, message: "Invalid eventId" });
    }

    let page = parseInt(req.query.page || "1", 10);
    let limit = parseInt(req.query.limit || "50", 10);

    if (!Number.isInteger(page) || page < 1 || page > 1000) page = 1;
    if (!Number.isInteger(limit) || limit < 1) limit = 50;
    limit = Math.min(limit, 100);

    const event = await Event.findByPk(eventId, {
      attributes: ["id", "average_rating", "total_reviews"],
    });

    if (!event) {
      return res.status(404).json({ success: false, message: "Event not found" });
    }

    const reviews = await Review.findAll({
      where: { event_id: eventId },
      include: [
        {
          model: User,
          as: "user",
          attributes: ["id", "full_name", "profile_image"],
        },
      ],
      order: [["created_at", "DESC"]],
      limit,
      offset: (page - 1) * limit,
    });

    return res.json({
      success: true,
      average_rating: event.average_rating,
      total_reviews: event.total_reviews,
      page,
      limit,
      reviews,
    });
  } catch (error) {
    console.error("GET REVIEWS ERROR:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch reviews",
    });
  }
}

// ✅ PENDING REVIEWS
async function getPendingReviews(req, res) {
  try {
    const user_id = req.user.id;

    const pending = await sequelize.query(
      `
      SELECT e.id, e.title
      FROM orders o
      JOIN events e ON o.event_id = e.id
      LEFT JOIN reviews r
        ON r.event_id = e.id AND r.user_id = o.customer_id
      WHERE o.customer_id = :user_id
      AND o.status = 'PAID'
      AND e.status = 'completed'
      AND r.id IS NULL
      GROUP BY e.id, e.title
      LIMIT 100
      `,
      {
        replacements: { user_id },
        type: sequelize.QueryTypes.SELECT,
      },
    );

    return res.json({
      success: true,
      reviews: pending,
    });
  } catch (error) {
    console.error("PENDING REVIEWS ERROR:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch pending reviews",
    });
  }
}

module.exports = {
  createReview,
  getEventReviews,
  getPendingReviews,
};
