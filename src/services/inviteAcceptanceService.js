const { Invite, Event, User } = require('../config/models');
const notificationService = require('./notificationService');

/**
 * When a user who was invited to an event completes a paid booking, mark any
 * pending invites for that event as accepted and notify the senders.
 */
async function acceptInvitesForBooking({ userId, eventId }) {
  if (!userId || !eventId) return;

  try {
    const pendingInvites = await Invite.findAll({
      where: {
        receiver_id: userId,
        event_id: eventId,
        status: 'sent',
      },
      attributes: ['id', 'sender_id', 'event_id'],
    });

    if (pendingInvites.length === 0) return;

    await Invite.update(
      { status: 'accepted' },
      { where: { id: pendingInvites.map((invite) => invite.id) } }
    );

    const [event, receiver] = await Promise.all([
      Event.findByPk(eventId, { attributes: ['id', 'title'] }),
      User.findByPk(userId, { attributes: ['id', 'full_name'] }),
    ]);

    const receiverName = receiver?.full_name || 'Your friend';
    const eventLabel = event?.title ? ` for "${event.title}"` : '';

    await notificationService.notifyManySafely(
      pendingInvites.map((invite) => ({
        userId: invite.sender_id,
        type: notificationService.NOTIFICATION_TYPES.INVITE_ACCEPTED,
        title: 'Invite Accepted',
        message: `${receiverName} accepted your invite${eventLabel} by booking a ticket.`,
        referenceType: event ? 'EVENT' : 'INVITE',
        referenceId: event ? event.id : invite.id,
      }))
    );
  } catch (error) {
    console.error('Invite acceptance sync failed:', error?.name || 'Error');
  }
}

module.exports = { acceptInvitesForBooking };
