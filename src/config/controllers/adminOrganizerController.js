
const { Op } = require("sequelize");
const { User, OrganizerKYC } = require("../models");
const auditLog = require("../../utils/auditLog");

/*
 * GET /api/admin/organizers
 *
 * Returns a paginated list of organizers and their KYC status.
 * Does not expose KYC document identifiers or URLs.
 */
exports.getOrganizers = async (req, res) => {
  try {
    const page = Math.min(
      10000,
      Math.max(1, Number.parseInt(req.query.page, 10) || 1)
    );
    const limit = Math.min(
      100,
      Math.max(1, Number.parseInt(req.query.limit, 10) || 20)
    );

    const offset = (page - 1) * limit;
    const search = String(req.query.search || "").trim();

    if (search.length > 100) {
      return res.status(400).json({
        success: false,
        message: "Search text cannot exceed 100 characters.",
      });
    }

    // Include KYC applicants who are still normal users so admins can review
    // pending applications before promotion.
    const kycApplicants = await OrganizerKYC.findAll({
      attributes: ["organizer_id"],
      raw: true,
    });
    const kycApplicantIds = kycApplicants
      .map((row) => Number(row.organizer_id))
      .filter((id) => Number.isSafeInteger(id) && id > 0);

    const conditions = [
      kycApplicantIds.length
        ? {
            [Op.or]: [
              { role: "organizer" },
              { id: { [Op.in]: kycApplicantIds } },
            ],
          }
        : { role: "organizer" },
    ];

    if (search) {
      const escapedSearch = search.replace(/[\\%_]/g, "\\$&");
      conditions.push({
        [Op.or]: [
          { full_name: { [Op.like]: `%${escapedSearch}%` } },
          { first_name: { [Op.like]: `%${escapedSearch}%` } },
          { last_name: { [Op.like]: `%${escapedSearch}%` } },
          { email: { [Op.like]: `%${escapedSearch}%` } },
        ],
      });
    }

    const where =
      conditions.length > 1
        ? { [Op.and]: conditions }
        : conditions[0];

    const result = await User.findAndCountAll({
      where,
      attributes: [
        "id",
        "first_name",
        "last_name",
        "full_name",
        "email",
        "phone",
        "role",
        "created_at",
      ],
      include: [
        {
          model: OrganizerKYC,
          as: "kyc",
          attributes: [
            "id",
            "status",
            "rejection_reason",
            "verified_at",
            "createdAt",
          ],
          required: false,
        },
      ],
      order: [["created_at", "DESC"]],
      limit,
      offset,
      distinct: true,
    });

    const organizers = result.rows.map((organizer) => {
      const data = organizer.toJSON();

      return {
        id: data.id,
        first_name: data.first_name,
        last_name: data.last_name,
        full_name: data.full_name,
        email: data.email,
        phone: data.phone,
        role: data.role,
        created_at: data.created_at,
        kyc: data.kyc
          ? {
              id: data.kyc.id,
              status: data.kyc.status,
              rejection_reason: data.kyc.rejection_reason,
              verified_at: data.kyc.verified_at,
              submitted_at: data.kyc.createdAt,
            }
          : {
              id: null,
              status: "not_submitted",
              rejection_reason: null,
              verified_at: null,
              submitted_at: null,
            },
      };
    });

    return res.status(200).json({
      success: true,
      message: "Organizers fetched successfully.",
      data: {
        organizers,
        pagination: {
          total: result.count,
          page,
          limit,
          total_pages: Math.ceil(result.count / limit),
        },
      },
    });
  } catch (error) {
    console.error("Admin Get Organizers Error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to fetch organizers.",
    });
  }
};

/*
 * GET /api/admin/organizers/:id
 *
 * Returns one organizer's profile and KYC review metadata.
 * Private document identifiers are deliberately excluded.
 */
exports.getOrganizerDetails = async (req, res) => {
  try {
    const organizerId = Number.parseInt(req.params.id, 10);

    if (!Number.isSafeInteger(organizerId) || organizerId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid organizer ID.",
      });
    }

    const organizer = await User.findOne({
      where: {
        id: organizerId,
      },
      attributes: [
        "id",
        "first_name",
        "last_name",
        "full_name",
        "email",
        "phone",
        "role",
        "created_at",
      ],
      include: [
        {
          model: OrganizerKYC,
          as: "kyc",
          attributes: [
            "id",
            "status",
            "rejection_reason",
            "verified_by",
            "verified_at",
            "business_name",
            "organizer_type",
            "verification_method",
            "terms_accepted_at",
            "createdAt",
            "updatedAt",
          ],
          required: false,
        },
      ],
    });

    if (!organizer) {
      return res.status(404).json({
        success: false,
        message: "Organizer not found.",
      });
    }

    const data = organizer.toJSON();

    if (data.role !== "organizer" && !data.kyc) {
      return res.status(404).json({
        success: false,
        message: "Organizer not found.",
      });
    }

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "ORGANIZER_DETAILS_VIEWED",
      targetType: "ORGANIZER",
      targetId: organizerId,
      outcome: "success",
      requestId: req.headers["x-request-id"],
    });

    return res.status(200).json({
      success: true,
      message: "Organizer details fetched successfully.",
      data: {
        organizer: {
          id: data.id,
          first_name: data.first_name,
          last_name: data.last_name,
          full_name: data.full_name,
          email: data.email,
          phone: data.phone,
          role: data.role,
          created_at: data.created_at,
        },
        kyc: data.kyc
          ? {
              id: data.kyc.id,
              status: data.kyc.status,
              rejection_reason: data.kyc.rejection_reason,
              verified_by: data.kyc.verified_by,
              verified_at: data.kyc.verified_at,
              business_name: data.kyc.business_name,
              organizer_type: data.kyc.organizer_type,
              verification_method:
                data.kyc.verification_method || "application",
              terms_accepted_at: data.kyc.terms_accepted_at,
              submitted_at: data.kyc.createdAt,
              updated_at: data.kyc.updatedAt,
            }
          : {
              id: null,
              status: "not_submitted",
              rejection_reason: null,
              verified_by: null,
              verified_at: null,
              business_name: null,
              organizer_type: null,
              verification_method: "application",
              terms_accepted_at: null,
              submitted_at: null,
              updated_at: null,
            },
      },
    });
  } catch (error) {
    console.error("Admin get organizer details error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Unable to fetch organizer details.",
    });
  }
};
