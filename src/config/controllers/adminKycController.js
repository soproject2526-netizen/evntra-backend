
const { OrganizerKYC, User, sequelize } = require("../models");
const notificationService = require("../../services/notificationService");
const cloudinary = require("../cloudinary");
const auditLog = require("../../utils/auditLog");

const KYC_FOLDER = "envenza/kyc";
const DOCUMENT_LINK_VALIDITY_SECONDS = 5 * 60;

function parseOrganizerId(value) {
  const id = Number(value);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return null;
  }

  return id;
}

function isValidKycAsset(publicId) {
  return (
    typeof publicId === "string" &&
    publicId.startsWith(`${KYC_FOLDER}/`) &&
    !publicId.includes("..")
  );
}

function generateDocumentUrl(publicId, format, resourceType) {
  if (!isValidKycAsset(publicId)) {
    throw new Error("Invalid KYC asset identifier.");
  }

  if (
    typeof format !== "string" ||
    !/^[a-zA-Z0-9]+$/.test(format)
  ) {
    throw new Error("Invalid KYC asset format.");
  }

  const expiresAt =
    Math.floor(Date.now() / 1000) +
    DOCUMENT_LINK_VALIDITY_SECONDS;

const url = cloudinary.utils.private_download_url(
  publicId,
  format,
  {
    resource_type: resourceType,
    type: "authenticated",
    expires_at: expiresAt,
    attachment: false
  }
);

  return {
    url,
    expires_at: new Date(expiresAt * 1000).toISOString(),
  };
}

/*
 * GET /api/admin/organizers/:id/kyc/documents
 *
 * Only an authenticated admin can request temporary KYC download links.
 */
exports.getKycDocuments = async (req, res) => {
  try {
    const organizerId = parseOrganizerId(req.params.id);

    if (!organizerId) {
      return res.status(400).json({
        success: false,
        message: "Invalid organizer ID.",
      });
    }

    const organizer = await User.findOne({
      where: {
        id: organizerId,
        role: "organizer",
      },
      attributes: ["id"],
    });

    if (!organizer) {
      return res.status(404).json({
        success: false,
        message: "Organizer not found.",
      });
    }

    const kyc = await OrganizerKYC.findOne({
      where: {
        organizer_id: organizerId,
      },
      attributes: [
        "id",
        "organizer_id",
        "aadhar_document",
        "aadhar_format",
        "pan_document",
        "pan_format",
        "verification_video",
        "verification_video_format",
        "status",
      ],
    });

    if (!kyc) {
      return res.status(404).json({
        success: false,
        message: "KYC submission not found.",
      });
    }

    if (
      !kyc.aadhar_format ||
      !kyc.pan_format ||
      !kyc.verification_video_format
    ) {
      return res.status(409).json({
        success: false,
        message:
          "KYC document format information is incomplete. The organizer must resubmit the documents.",
      });
    }

    const aadhar = generateDocumentUrl(
      kyc.aadhar_document,
      kyc.aadhar_format,
      "image"
    );

    const pan = generateDocumentUrl(
      kyc.pan_document,
      kyc.pan_format,
      "image"
    );

    const video = generateDocumentUrl(
      kyc.verification_video,
      kyc.verification_video_format,
      "video"
    );

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "KYC_DOCUMENTS_VIEWED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { kyc_id: kyc.id },
    });

    return res.status(200).json({
      success: true,
      message: "Temporary KYC document links generated successfully.",
      data: {
        organizer_id: organizerId,
        kyc_id: kyc.id,
        status: kyc.status,
        documents: {
          aadhar: aadhar.url,
          pan: pan.url,
          verification_video: video.url,
        },
        expires_at: aadhar.expires_at,
        validity_seconds: DOCUMENT_LINK_VALIDITY_SECONDS,
      },
    });
  } catch (error) {
    console.error("Admin KYC Document Access Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to generate KYC document links.",
    });
  }
};

/*
 * PATCH /api/admin/organizers/:id/kyc/approve
 *
 * Approves only a pending KYC submission.
 */
exports.approveKyc = async (req, res) => {
  const organizerId = parseOrganizerId(req.params.id);

  if (!organizerId) {
    return res.status(400).json({
      success: false,
      message: "Invalid organizer ID.",
    });
  }

  if (!req.user?.id) {
    return res.status(401).json({
      success: false,
      message: "Admin authentication required.",
    });
  }

  let transaction;

  try {
    transaction = await sequelize.transaction();
    const organizer = await User.findOne({
      where: {
        id: organizerId,
        role: "organizer",
      },
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!organizer) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: "Organizer not found.",
      });
    }

    const kyc = await OrganizerKYC.findOne({
      where: {
        organizer_id: organizerId,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!kyc) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: "KYC submission not found.",
      });
    }

    if (kyc.status !== "pending") {
      await transaction.rollback();

      return res.status(409).json({
        success: false,
        message: `Only pending KYC submissions can be approved. Current status: ${kyc.status}.`,
        status: kyc.status,
      });
    }

    await kyc.update(
      {
        status: "approved",
        rejection_reason: null,
        verified_by: req.user.id,
        verified_at: new Date(),
      },
      { transaction }
    );

    await transaction.commit();

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "KYC_APPROVED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { kyc_id: kyc.id },
    });

    await notificationService.notifySafely({
      userId: organizerId,
      type: notificationService.NOTIFICATION_TYPES.KYC_APPROVED,
      title: "KYC Approved",
      message:
        "Your KYC verification has been approved. You can now create and publish events.",
      referenceType: "KYC",
      referenceId: kyc.id,
    });

    return res.status(200).json({
      success: true,
      message: "Organizer KYC approved successfully.",
      data: {
        organizer_id: organizerId,
        status: "approved",
        verified_by: req.user.id,
        verified_at: kyc.verified_at,
      },
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }

    console.error("Admin Approve KYC Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to approve organizer KYC.",
    });
  }
};

/*
 * PATCH /api/admin/organizers/:id/kyc/reject
 *
 * Rejection requires a reason and only applies to pending submissions.
 */
exports.rejectKyc = async (req, res) => {
  const organizerId = parseOrganizerId(req.params.id);

  if (!organizerId) {
    return res.status(400).json({
      success: false,
      message: "Invalid organizer ID.",
    });
  }

  if (!req.user?.id) {
    return res.status(401).json({
      success: false,
      message: "Admin authentication required.",
    });
  }

  const rejectionReason = String(
    req.body?.rejection_reason || ""
  ).trim();

  if (!rejectionReason) {
    return res.status(400).json({
      success: false,
      message: "A rejection reason is required.",
    });
  }

  if (rejectionReason.length > 255) {
    return res.status(400).json({
      success: false,
      message: "Rejection reason cannot exceed 255 characters.",
    });
  }

  let transaction ;

  try {
    transaction = await sequelize.transaction();
    const organizer = await User.findOne({
      where: {
        id: organizerId,
        role: "organizer",
      },
      attributes: ["id"],
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!organizer) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: "Organizer not found.",
      });
    }

    const kyc = await OrganizerKYC.findOne({
      where: {
        organizer_id: organizerId,
      },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (!kyc) {
      await transaction.rollback();

      return res.status(404).json({
        success: false,
        message: "KYC submission not found.",
      });
    }

    if (kyc.status !== "pending") {
      await transaction.rollback();

      return res.status(409).json({
        success: false,
        message: `Only pending KYC submissions can be rejected. Current status: ${kyc.status}.`,
        status: kyc.status,
      });
    }

    await kyc.update(
      {
        status: "rejected",
        rejection_reason: rejectionReason,
        verified_by: req.user.id,
        verified_at: new Date(),
      },
      { transaction }
    );

    await transaction.commit();

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "KYC_REJECTED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { kyc_id: kyc.id, reason_length: rejectionReason.length },
    });

    await notificationService.notifySafely({
      userId: organizerId,
      type: notificationService.NOTIFICATION_TYPES.KYC_REJECTED,
      title: "KYC Needs Attention",
      message: `Your KYC verification was rejected. Reason: ${rejectionReason}. Please update and resubmit your documents.`,
      referenceType: "KYC",
      referenceId: kyc.id,
    });

    return res.status(200).json({
      success: true,
      message: "Organizer KYC rejected successfully.",
      data: {
        organizer_id: organizerId,
        status: "rejected",
        rejection_reason: rejectionReason,
        verified_by: req.user.id,
        verified_at: kyc.verified_at,
      },
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }

    console.error("Admin Reject KYC Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to reject organizer KYC.",
    });
  }
};
