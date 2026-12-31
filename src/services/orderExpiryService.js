const { Op } = require('sequelize');

/**
 * Atomically expires abandoned PENDING orders older than maxAgeMinutes
 * and restores reserved ticket inventory (Checklist G20 / M09).
 */
async function expirePendingOrders({
  maxAgeMinutes = 15,
  batchSize = 50,
  sequelize,
  Order,
  EventTicket,
} = {}) {
  const models = !sequelize || !Order || !EventTicket ? require('../config/models') : null;
  const db = sequelize || models.sequelize;
  const OrderModel = Order || models.Order;
  const TicketModel = EventTicket || models.EventTicket;

  const cutoff = new Date(Date.now() - Math.max(1, Number(maxAgeMinutes) || 15) * 60 * 1000);
  const candidates = await OrderModel.findAll({
    where: {
      status: 'PENDING',
      created_at: { [Op.lt]: cutoff },
    },
    attributes: ['id'],
    limit: Math.min(200, Math.max(1, Number(batchSize) || 50)),
    raw: true,
  });

  let expiredCount = 0;
  let restoredTickets = 0;

  for (const row of candidates) {
    await db.transaction(async (transaction) => {
      const order = await OrderModel.findOne({
        where: { id: row.id },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!order || order.status !== 'PENDING') return;

      const ticket = await TicketModel.findOne({
        where: { event_id: order.event_id, ticket_type: order.ticket_type },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (ticket) {
        ticket.quantity = Number(ticket.quantity || 0) + Number(order.quantity || 0);
        await ticket.save({ transaction });
        restoredTickets += Number(order.quantity || 0);
      }

      order.status = 'FAILED';
      await order.save({ transaction });
      expiredCount += 1;
    });
  }

  return { expiredCount, restoredTickets };
}

module.exports = { expirePendingOrders };
