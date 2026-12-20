
const { Op } = require("sequelize");
const { User, City } = require("../models");
const auditLog = require("../../utils/auditLog");

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 100;

function parsePositiveInteger(value, fallback) {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

// ============================================================
// GET ALL USERS
// GET /api/admin/users
// ============================================================

async function getUsers(req, res) {
  try {
    const page = Math.min(
      10000,
      parsePositiveInteger(req.query.page, DEFAULT_PAGE)
    );

    const limit = Math.min(
      parsePositiveInteger(req.query.limit, DEFAULT_LIMIT),
      MAX_LIMIT
    );

    const offset = (page - 1) * limit;
    const where = {};

    // Search by name, email, or phone.
    if (req.query.search !== undefined) {
      const search = String(req.query.search).trim();

      if (search.length > 100) {
        return res.status(400).json({
          success: false,
          message: "Search query cannot exceed 100 characters",
        });
      }

      if (search) {
        const escapedSearch = search.replace(/[\\%_]/g, "\\$&");
        where[Op.or] = [
          { first_name: { [Op.like]: `%${escapedSearch}%` } },
          { last_name: { [Op.like]: `%${escapedSearch}%` } },
          { full_name: { [Op.like]: `%${escapedSearch}%` } },
          { email: { [Op.like]: `%${escapedSearch}%` } },
          { phone: { [Op.like]: `%${escapedSearch}%` } },
        ];
      }
    }

    // Filter by role.
    if (req.query.role !== undefined) {
      const role = String(req.query.role).trim().toLowerCase();

      if (!["user", "organizer", "admin"].includes(role)) {
        return res.status(400).json({
          success: false,
          message: "Invalid role filter",
        });
      }

      where.role = role;
    }

    // Filter by verification status.
    if (req.query.is_verified !== undefined) {
      const verified = String(req.query.is_verified).toLowerCase();

      if (!["true", "false", "1", "0"].includes(verified)) {
        return res.status(400).json({
          success: false,
          message: "is_verified must be true, false, 1, or 0",
        });
      }

      where.is_verified =
        verified === "true" || verified === "1";
    }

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
        "is_verified",
        "city_id",
        "profile_image",
        "created_at",
        "updated_at",
      ],

      include: [
        {
          model: City,
          as: "city",
          attributes: ["id", "name", "state"],
          required: false,
        },
      ],

      order: [
        ["created_at", "DESC"],
        ["id", "DESC"],
      ],

      limit,
      offset,
      distinct: true,
    });

    return res.status(200).json({
      success: true,
      message: "Users fetched successfully",

      pagination: {
        total: result.count,
        page,
        limit,
        totalPages: Math.ceil(result.count / limit),
      },

      data: result.rows,
    });
  } catch (error) {
    console.error("Admin getUsers error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to fetch users",
    });
  }
}

// ============================================================
// GET USER DETAILS
// GET /api/admin/users/:id
// ============================================================

async function getUserDetails(req, res) {
  try {
    const userId = Number(req.params.id);

    if (!Number.isInteger(userId) || userId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid user ID",
      });
    }

    const user = await User.findByPk(userId, {
      attributes: [
        "id",
        "first_name",
        "last_name",
        "full_name",
        "email",
        "phone",
        "role",
        "is_verified",
        "city_id",
        "profile_image",
        "created_at",
        "updated_at",
      ],

      include: [
        {
          model: City,
          as: "city",
          attributes: ["id", "name", "state"],
          required: false,
        },
      ],
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    auditLog({
      actorId: req.user?.id ?? null,
      actorRole: "admin",
      action: "USER_DETAILS_VIEWED",
      targetType: "USER",
      targetId: user.id,
      outcome: "success",
      requestId: req.headers["x-request-id"],
    });

    return res.status(200).json({
      success: true,
      message: "User details fetched successfully",
      data: user,
    });
  } catch (error) {
    console.error("Admin getUserDetails error:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to fetch user details",
    });
  }
}

module.exports = {
  getUsers,
  getUserDetails,
};
