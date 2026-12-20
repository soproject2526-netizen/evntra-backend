const { Op } = require("sequelize");
const { User, Invite, Event } = require("../models");
const notificationService = require("../../services/notificationService");

const NOTIFICATION_TYPES = notificationService.NOTIFICATION_TYPES;

async function buildInviteContext(senderId, eventId) {
  const [sender, event] = await Promise.all([
    User.findByPk(senderId, { attributes: ["id", "full_name"] }),
    eventId
      ? Event.findByPk(eventId, { attributes: ["id", "title"] })
      : Promise.resolve(null),
  ]);
  return {
    senderName: sender?.full_name || "Someone",
    eventTitle: event?.title || null,
  };
}

async function notifyInviteReceived({ senderId, receiverId, inviteId, eventId }) {
  try {
    const { senderName, eventTitle } = await buildInviteContext(
      senderId,
      eventId
    );
    await notificationService.notifySafely({
      userId: receiverId,
      type: NOTIFICATION_TYPES.INVITE_RECEIVED,
      title: eventTitle ? "New Event Invite" : "New Invite",
      message: eventTitle
        ? `${senderName} invited you to "${eventTitle}".`
        : `${senderName} sent you an invite on Eventra.`,
      referenceType: eventId ? "EVENT" : "INVITE",
      referenceId: eventId || inviteId,
    });
  } catch (error) {
    console.error("Invite notification failed:", error?.name || "Error");
  }
}

// ✅ 1. Get Invite Friends List
async function getInviteFriends(req, res, next) {
  try {
    const userId = req.user.id;

    // Get all users except current user
    const users = await User.findAll({
      where: {
        id: {
          [require("sequelize").Op.ne]: userId,
        },
      },
      attributes: [
        "id",
        "first_name",
        "last_name",
        "full_name",
        "profile_image",
      ],
      order: [["id", "DESC"]],
      limit: 1000,
    });

    // Get already invited users
    const invites = await Invite.findAll({
      where: { sender_id: userId },
      attributes: ["receiver_id"],
    });

    const invitedIds = invites.map((i) => i.receiver_id);

    const host = req.protocol + "://" + req.get("host");

    const data = users.map((user) => {
      const profileImageUrl = user.profile_image || null;

      return {
        id: user.id,
        name: user.full_name,
        avatar: profileImageUrl,
        invited: invitedIds.includes(user.id),
      };
    });

    return res.json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

// ✅ 2. Send Invite (Single)
async function sendInvite(req, res, next) {
  try {
    const senderId = req.user.id;
    const { receiver_id, event_id } = req.body || {};

    const receiverId = Number(receiver_id);
    if (!Number.isInteger(receiverId) || receiverId <= 0) {
      return res.status(400).json({
        success: false,
        message: "A valid receiver_id is required",
      });
    }

    if (receiverId === senderId) {
      return res.status(400).json({
        success: false,
        message: "You cannot invite yourself",
      });
    }

    let eventId = null;
    if (event_id !== undefined && event_id !== null && event_id !== "") {
      eventId = Number(event_id);
      if (!Number.isSafeInteger(eventId) || eventId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid event_id",
        });
      }
    }

    const [receiver, event] = await Promise.all([
      User.findByPk(receiverId, { attributes: ["id"] }),
      eventId ? Event.findByPk(eventId, { attributes: ["id"] }) : Promise.resolve(true),
    ]);

    if (!receiver) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (!event) {
      return res.status(404).json({
        success: false,
        message: "Event not found",
      });
    }

    // Check already invited
    const existingInvite = await Invite.findOne({
      where: {
        sender_id: senderId,
        receiver_id: receiverId,
      },
    });

    if (existingInvite) {
      return res.status(400).json({
        success: false,
        message: "Already invited",
      });
    }

    // Create invite
    const invite = await Invite.create({
      sender_id: senderId,
      receiver_id: receiverId,
      event_id: eventId,
    });

    await notifyInviteReceived({
      senderId,
      receiverId,
      inviteId: invite.id,
      eventId,
    });

    return res.json({
      success: true,
      message: "Invite sent successfully",
      data: invite,
    });
  } catch (err) {
    next(err);
  }
}

// ✅ 3. Bulk Invite (For SEND INVITATION Button)
async function bulkInvite(req, res, next) {
  try {
    const senderId = req.user.id;
    const { receiver_ids, event_id } = req.body || {};

    if (!Array.isArray(receiver_ids)) {
      return res.status(400).json({
        success: false,
        message: "receiver_ids must be an array",
      });
    }

    const MAX_BULK_INVITES = 50;
    if (receiver_ids.length > MAX_BULK_INVITES) {
      return res.status(400).json({
        success: false,
        message: `At most ${MAX_BULK_INVITES} invites can be sent at once`,
      });
    }

    let eventId = null;
    if (event_id !== undefined && event_id !== null && event_id !== "") {
      eventId = Number(event_id);
      if (!Number.isSafeInteger(eventId) || eventId <= 0) {
        return res.status(400).json({
          success: false,
          message: "Invalid event_id",
        });
      }
      const event = await Event.findByPk(eventId, { attributes: ["id"] });
      if (!event) {
        return res.status(404).json({
          success: false,
          message: "Event not found",
        });
      }
    }

    const candidateIds = [
      ...new Set(
        receiver_ids
          .map((id) => Number(id))
          .filter((id) => Number.isInteger(id) && id > 0 && id !== senderId)
      ),
    ];

    if (candidateIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid receiver_ids provided",
      });
    }

    const [existingUsers, existingInvites] = await Promise.all([
      User.findAll({
        where: { id: { [Op.in]: candidateIds } },
        attributes: ["id"],
      }),
      Invite.findAll({
        where: { sender_id: senderId, receiver_id: { [Op.in]: candidateIds } },
        attributes: ["receiver_id"],
      }),
    ]);

    const validUserIds = new Set(existingUsers.map((u) => Number(u.id)));
    const alreadyInvited = new Set(
      existingInvites.map((i) => Number(i.receiver_id))
    );

    const newReceiverIds = candidateIds.filter(
      (id) => validUserIds.has(id) && !alreadyInvited.has(id)
    );

    if (newReceiverIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: "All selected users are already invited or invalid",
      });
    }

    const invitesData = newReceiverIds.map((id) => ({
      sender_id: senderId,
      receiver_id: id,
      event_id: eventId,
    }));

    const createdInvites = await Invite.bulkCreate(invitesData);

    try {
      const { senderName, eventTitle } = await buildInviteContext(
        senderId,
        eventId
      );
      await notificationService.notifyManySafely(
        createdInvites.map((invite) => ({
          userId: invite.receiver_id,
          type: NOTIFICATION_TYPES.INVITE_RECEIVED,
          title: eventTitle ? "New Event Invite" : "New Invite",
          message: eventTitle
            ? `${senderName} invited you to "${eventTitle}".`
            : `${senderName} sent you an invite on Eventra.`,
          referenceType: eventId ? "EVENT" : "INVITE",
          referenceId: eventId || invite.id,
        }))
      );
    } catch (notificationError) {
      console.error("Bulk invite notifications failed:", notificationError?.name || "Error");
    }

    return res.json({
      success: true,
      message: "Bulk invites sent successfully",
      sent_count: createdInvites.length,
    });
  } catch (err) {
    next(err);
  }
}

// ✅ 4. Get My Sent Invites
async function getMyInvites(req, res, next) {
  try {
    const userId = req.user.id;

    const invites = await Invite.findAll({
      where: { sender_id: userId },
      include: [
        {
          model: User,
          as: "receiver",
          attributes: ["id", "full_name", "profile_image"],
        },
      ],
      order: [["id", "DESC"]],
      limit: 500,
    });

    const host = req.protocol + "://" + req.get("host");

    const data = invites.map((invite) => ({
      id: invite.id,
      receiver_id: invite.receiver_id,
      name: invite.receiver?.full_name,
      avatar: invite.receiver?.profile_image
        ? `${host}/${invite.receiver.profile_image.replace(/\\/g, "/")}`
        : null,
      status: invite.status,
    }));

    return res.json({
      success: true,
      data,
    });
  } catch (err) {
    next(err);
  }
}

// 5. Accept or reject an invite (receiver only)
async function respondToInvite(req, res, next, status) {
  try {
    const userId = req.user.id;
    const inviteId = Number(req.params.id);

    if (!Number.isInteger(inviteId) || inviteId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid invite id",
      });
    }

    const [updatedRows] = await Invite.update(
      { status },
      {
        where: {
          id: inviteId,
          receiver_id: userId,
          status: "sent",
        },
      }
    );

    if (updatedRows === 0) {
      const existing = await Invite.findOne({
        where: { id: inviteId, receiver_id: userId },
      });

      if (!existing) {
        return res.status(404).json({
          success: false,
          message: "Invite not found",
        });
      }

      return res.status(409).json({
        success: false,
        message: `Invite is already ${existing.status}`,
      });
    }

    const invite = await Invite.findByPk(inviteId);

    if (status === "accepted") {
      try {
        const [receiver, event] = await Promise.all([
          User.findByPk(userId, { attributes: ["id", "full_name"] }),
          invite.event_id
            ? Event.findByPk(invite.event_id, { attributes: ["id", "title"] })
            : Promise.resolve(null),
        ]);
        const receiverName = receiver?.full_name || "Your friend";
        const eventLabel = event?.title ? ` for "${event.title}"` : "";
        await notificationService.notifySafely({
          userId: invite.sender_id,
          type: NOTIFICATION_TYPES.INVITE_ACCEPTED,
          title: "Invite Accepted",
          message: `${receiverName} accepted your invite${eventLabel}.`,
          referenceType: event ? "EVENT" : "INVITE",
          referenceId: event ? event.id : invite.id,
        });
      } catch (notificationError) {
        console.error(
          "Invite accepted notification failed:",
          notificationError.message || notificationError
        );
      }
    }

    return res.json({
      success: true,
      message: `Invite ${status} successfully`,
      data: invite,
    });
  } catch (err) {
    next(err);
  }
}

async function acceptInvite(req, res, next) {
  return respondToInvite(req, res, next, "accepted");
}

async function rejectInvite(req, res, next) {
  return respondToInvite(req, res, next, "rejected");
}

// 6. Invites received by the current user
async function getReceivedInvites(req, res, next) {
  try {
    const userId = req.user.id;
    const invites = await Invite.findAll({
      where: { receiver_id: userId },
      include: [
        {
          model: User,
          as: "sender",
          attributes: ["id", "full_name", "profile_image"],
        },
        {
          model: Event,
          as: "event",
          attributes: ["id", "title"],
        },
      ],
      order: [["id", "DESC"]],
      limit: 500,
    });

    return res.json({
      success: true,
      data: invites.map((invite) => ({
        id: invite.id,
        sender_id: invite.sender_id,
        sender_name: invite.sender?.full_name || "User",
        sender_avatar: invite.sender?.profile_image || null,
        event_id: invite.event_id,
        event_title: invite.event?.title || null,
        status: invite.status,
        created_at: invite.created_at,
      })),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getInviteFriends,
  sendInvite,
  bulkInvite,
  getMyInvites,
  getReceivedInvites,
  acceptInvite,
  rejectInvite,
};
