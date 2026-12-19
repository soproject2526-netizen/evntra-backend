const notificationService = require('./notificationService');
const { acceptInvitesForBooking } = require('./inviteAcceptanceService');

async function notifyPaymentSuccess({ userId, orderId, eventId, amount }) {
  if (!userId || !orderId) return;

  const types = notificationService.NOTIFICATION_TYPES;
  const amountLabel = Number(amount || 0).toFixed(2);

  await notificationService.notifyManySafely([
    {
      userId,
      type: types.PAYMENT_SUCCESS,
      title: 'Payment Successful',
      message: `Your payment of ₹${amountLabel} was completed successfully.`,
      referenceType: 'BOOKING',
      referenceId: orderId,
    },
    {
      userId,
      type: types.BOOKING_CONFIRMED,
      title: 'Booking Confirmed',
      message: 'Your booking has been successfully confirmed.',
      referenceType: 'BOOKING',
      referenceId: orderId,
    },
  ]);

  await acceptInvitesForBooking({ userId, eventId });
}

async function notifyPaymentFailed({ userId, orderId, amount, reason }) {
  if (!userId || !orderId) return;

  const amountLabel = amount ? ` of ₹${Number(amount).toFixed(2)}` : '';
  const reasonText = reason ? ` Reason: ${reason}` : '';

  await notificationService.notifySafely({
    userId,
    type: notificationService.NOTIFICATION_TYPES.PAYMENT_FAILED,
    title: 'Payment Failed',
    message: `Your payment${amountLabel} could not be completed.${reasonText} You can retry from your booking.`,
    referenceType: 'BOOKING',
    referenceId: orderId,
  });
}

module.exports = { notifyPaymentSuccess, notifyPaymentFailed };
