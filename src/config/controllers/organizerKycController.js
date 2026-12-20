const { OrganizerKYC, sequelize } = require("../models");
const auditLog = require("../../utils/auditLog");

const ALLOWED_ORGANIZER_TYPES = [
  "individual",
  "business",
  "community",
  "education",
  "nonprofit",
  "other",
];

function cleanText(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function wasAccepted(value) {
  return (
    value === true ||
    value === 1 ||
    value === "1" ||
    String(value).toLowerCase() === "true"
  );
}

function publicStatusData(kyc) {
  if (!kyc) {
    return {
      status: "not_submitted",
      rejection_reason: null,
      verified_at: null,
      submitted_at: null,
      updated_at: null,
      business_name: null,
      organizer_type: null,
      verification_method: "application",
      terms_accepted_at: null,
    };
  }

  return {
    status: kyc.status,
    rejection_reason: kyc.rejection_reason,
    verified_at: kyc.verified_at,
    submitted_at: kyc.createdAt,
    updated_at: kyc.updatedAt,
    business_name: kyc.business_name,
    organizer_type: kyc.organizer_type,
    verification_method: kyc.verification_method || "application",
    terms_accepted_at: kyc.terms_accepted_at,
  };
}

/*
 * POST /api/organizer/kyc
 *
 * Lightweight organizer application. Collects no government ID documents or
 * verification video. The account stays `user` until an admin approves.
 */
exports.submitKYC = async (req, res) => {
  const organizerId = req.user?.id;

  if (!organizerId) {
    return res.status(401).json({
      success: false,
      message: "Authentication required.",
    });
  }

  if (!["user", "organizer"].includes(req.user.role)) {
    return res.status(403).json({
      success: false,
      message: "Only user accounts can apply to become an organizer.",
    });
  }

  const businessName = cleanText(req.body?.business_name, 150);
  const organizerType = cleanText(req.body?.organizer_type, 30).toLowerCase();
  const acceptTerms = wasAccepted(req.body?.accept_terms);

  if (businessName.length < 2) {
    return res.status(400).json({
      success: false,
      message: "Organizer or business name must be between 2 and 150 characters.",
    });
  }

  if (!ALLOWED_ORGANIZER_TYPES.includes(organizerType)) {
    return res.status(400).json({
      success: false,
      message: "Please select a valid organizer type.",
    });
  }

  if (!acceptTerms) {
    return res.status(400).json({
      success: false,
      message: "You must accept the organizer terms to apply.",
    });
  }

  let transaction;

  try {
    transaction = await sequelize.transaction();

    const existing = await OrganizerKYC.findOne({
      where: { organizer_id: organizerId },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });

    if (existing && existing.status === "pending") {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: "Your organizer application is already under review.",
      });
    }

    if (existing && existing.status === "approved") {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: "Your organizer application is already approved.",
      });
    }

    const applicationData = {
      business_name: businessName,
      organizer_type: organizerType,
      verification_method: "application",
      terms_accepted_at: new Date(),
      status: "pending",
      rejection_reason: null,
      verified_by: null,
      verified_at: null,
      // Never collect or retain ID documents in the lightweight flow.
      aadhar_document: null,
      aadhar_format: null,
      pan_document: null,
      pan_format: null,
      verification_video: null,
      verification_video_format: null,
    };

    if (existing) {
      await existing.update(applicationData, { transaction });
    } else {
      await OrganizerKYC.create(
        { organizer_id: organizerId, ...applicationData },
        { transaction }
      );
    }

    await transaction.commit();

    auditLog({
      actorId: organizerId,
      actorRole: req.user.role,
      action: "ORGANIZER_APPLICATION_SUBMITTED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
      details: { organizer_type: organizerType, business_name_provided: true },
    });

    return res.status(200).json({
      success: true,
      message: "Application submitted. An admin will review it shortly.",
      data: {
        status: "pending",
        message: "Your application is awaiting admin approval.",
      },
    });
  } catch (error) {
    if (transaction && !transaction.finished) {
      await transaction.rollback();
    }

    if (error?.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({
        success: false,
        message: "Your organizer application is already under review.",
      });
    }

    console.error("Organizer application error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to submit organizer application. Please try again.",
    });
  }
};

/*
 * GET /api/organizer/kyc/status
 *
 * Returns the organizer application status for the authenticated user.
 */
exports.getKYCStatus = async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    if (!["user", "organizer"].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Only user accounts can access organizer application status.",
      });
    }

    const kyc = await OrganizerKYC.findOne({
      where: { organizer_id: req.user.id },
      attributes: [
        "status",
        "rejection_reason",
        "verified_at",
        "business_name",
        "organizer_type",
        "verification_method",
        "terms_accepted_at",
        "createdAt",
        "updatedAt",
      ],
    });

    return res.status(200).json({
      success: true,
      message: kyc
        ? "Organizer application status fetched successfully."
        : "No organizer application submitted yet.",
      data: publicStatusData(kyc),
    });
  } catch (error) {
    console.error("Organizer application status error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to fetch organizer application status.",
    });
  }
};
