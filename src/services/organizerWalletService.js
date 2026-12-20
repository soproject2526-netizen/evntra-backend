
const { Op, Sequelize } = require("sequelize");

const {
  Event,
  Order,
  Withdrawal,
} = require("../config/models");

const roundMoney = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round((n + Number.EPSILON) * 100) / 100 : 0;
};

exports.getOrganizerWallet = async (organizerId, options = {}) => {
  const { transaction } = options;

  try {
    // 1. Get events belonging to this organizer.
    const events = await Event.findAll({
      where: {
        organizer_id: organizerId,
      },
      attributes: ["id"],
      raw: true,
      transaction,
    });

    const eventIds = events.map((event) => event.id);

    // 2. Calculate revenue from paid orders only.
    let totalRevenue = 0;

    if (eventIds.length > 0) {
      const revenueResult = await Order.findOne({
        attributes: [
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
        transaction,
      });

      totalRevenue = roundMoney(revenueResult?.total_revenue || 0);
    }

    // 3. Existing platform fee assumption.
    // The 10% rate requires separate business-policy approval.
    const platformFee = roundMoney(totalRevenue * 0.1);

    // 4. Net earnings.
    const netEarnings = roundMoney(totalRevenue - platformFee);

    // 5. Approved withdrawals.
    const withdrawnResult = await Withdrawal.sum("amount", {
      where: {
        organizer_id: organizerId,
        status: "approved",
      },
      transaction,
    });

    const withdrawnAmount = roundMoney(withdrawnResult || 0);

    // 6. Pending withdrawals.
    const pendingResult = await Withdrawal.sum("amount", {
      where: {
        organizer_id: organizerId,
        status: "pending",
      },
      transaction,
    });

    const pendingAmount = roundMoney(pendingResult || 0);

    // 7. Available balance.
    const availableBalance = Math.max(
      0,
      roundMoney(netEarnings - withdrawnAmount - pendingAmount),
    );

    return {
      total_revenue: totalRevenue,
      platform_fee: platformFee,
      net_earnings: netEarnings,
      withdrawn_amount: withdrawnAmount,
      pending_amount: pendingAmount,
      available_balance: availableBalance,
    };
  } catch (error) {
    console.error("Organizer wallet service error:", error?.name || "Error");
    throw error;
  }
};
