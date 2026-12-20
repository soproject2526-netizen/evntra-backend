
const {
  User,
  Event,
  Order,
  Payment,
  OrganizerKYC,
} = require("../models");

/**
 * GET /api/admin/dashboard/stats
 *
 * Returns the main statistics for the Admin Dashboard.
 *
 * Access:
 * Admin only (protected by adminRoutes.js middleware).
 */
async function getDashboardStats(req, res) {
  try {
    const [
      totalUsers,
      totalOrganizers,
      totalEvents,
      totalBookings,
      totalRevenue,
      pendingOrders,
      failedPayments,
      pendingKYC,
    ] = await Promise.all([
      // Total normal users
      User.count({
        where: {
          role: "user",
        },
      }),

      // Total organizers
      User.count({
        where: {
          role: "organizer",
        },
      }),

      // Total events
      Event.count(),

      // Only successfully paid bookings
      Order.count({
        where: {
          status: "PAID",
        },
      }),

      // Revenue from successful payments only
      Payment.sum("amount", {
        where: {
          status: "SUCCESS",
        },
      }),

      // Orders awaiting payment
      Order.count({
        where: {
          status: "PENDING",
        },
      }),

      // Failed payment attempts
      Payment.count({
        where: {
          status: "FAILED",
        },
      }),

      // Organizer KYC awaiting approval
      OrganizerKYC.count({
        where: {
          status: "pending",
        },
      }),
    ]);

    return res.status(200).json({
      success: true,
      message: "Admin dashboard statistics fetched successfully",

      data: {
        total_users: totalUsers,
        total_organizers: totalOrganizers,
        total_events: totalEvents,
        total_bookings: totalBookings,
        total_revenue: Number(totalRevenue || 0),
        pending_orders: pendingOrders,
        failed_payments: failedPayments,
        pending_kyc: pendingKYC,
      },
    });
  } catch (error) {
    console.error("Admin Dashboard Stats Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to fetch admin dashboard statistics",
    });
  }
}

module.exports = {
  getDashboardStats,
};
