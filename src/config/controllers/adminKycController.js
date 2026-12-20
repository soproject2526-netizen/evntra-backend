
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

    // Any authenticated non-admin user may have a pending KYC application.
    const applicant = await User.findOne({
      where: {
        id: organizerId,
      },
      attributes: ["id", "role"],
    });

    if (!applicant || !["user", "organizer"].includes(applicant.role)) {
      return res.status(404).json({
        success: false,
        message: "Organizer not found.",
      });
    }

    const kyc = await OrganizerKYC.findOne({
      where: {
        organizer_id: organizerId,
      },
      attributes: ["id", "status", "organizer_id"],
    });

    if (!kyc) {
      return res.status(404).json({
        success: false,
        message: "Organizer application not found.",
      });
    }

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "ORGANIZER_APPLICATION_VIEWED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { kyc_id: kyc.id },
    });

    // The current flow collects no sensitive documents. Keep this endpoint
    // safe for older admin builds by returning an empty document map.
    return res.status(200).json({
      success: true,
      message: "No sensitive KYC documents are collected in this flow.",
      data: {
        organizer_id: organizerId,
        kyc_id: kyc.id,
        status: kyc.status,
        verification_method: "application",
        documents: {},
      },
    });
  } catch (error) {
    console.error("Admin KYC Application Access Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to load organizer application.",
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
      },
      attributes: ["id", "role"],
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

    // Promotion to organizer happens only here, after admin approval.
    const promoted = organizer.role !== "organizer";
    if (promoted) {
      await organizer.update({ role: "organizer" }, { transaction });
    }

    await transaction.commit();

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "KYC_APPROVED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { kyc_id: kyc.id, promoted_to_organizer: promoted },
    });

    await notificationService.notifySafely({
      userId: organizerId,
      type: notificationService.NOTIFICATION_TYPES.KYC_APPROVED,
      title: "Application Approved",
      message:
        "Your organizer application has been approved. You can now create and publish events.",
      referenceType: "KYC",
      referenceId: kyc.id,
    });

    return res.status(200).json({
      success: true,
      message: "Organizer application approved successfully.",
      data: {
        organizer_id: organizerId,
        status: "approved",
        role: "organizer",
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
      },
      attributes: ["id", "role"],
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
      title: "Application Needs Attention",
      message: `Your organizer application was rejected. Reason: ${rejectionReason}. Please update and resubmit your application.`,
      referenceType: "KYC",
      referenceId: kyc.id,
    });

    return res.status(200).json({
      success: true,
      message: "Organizer application rejected successfully.",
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
