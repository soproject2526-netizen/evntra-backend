const { Op } = require("sequelize");
const { City, User, Order, Event } = require("../models");
const crypto = require("crypto");
const cloudinary = require("../cloudinary");
const { validateFileBuffer } = require("../../utils/fileMagicBytes");

function parseStrictCityId(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && /^[1-9][0-9]*$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) ? parsed : null;
  }
  return null;
}

async function selectCity(req, res, next) {
  try {
    const { city_id } = req.body || {};

    const parsedCityId = parseStrictCityId(city_id);
    if (parsedCityId == null)
      return res.status(400).json({ message: "city_id is required" });

    // Check city exists
    const city = await City.findOne({
      where: { id: parsedCityId },
    });

    if (!city) return res.status(404).json({ message: "City not found" });

    // Save selected city to logged-in user
    // req.user.city_id = city_id;
    // await req.user.save();

    if (!req.user?.id) {
      return res.status(401).json({ success: false, message: "Authentication required" });
    }

    // Fetch logged-in user from DB (req.user is JWT payload)
    const user = await User.findByPk(req.user.id);

    if (!user) return res.status(404).json({ message: "User not found" });

    user.city_id = parsedCityId;
    await user.save();

    return res.json({
      success: true,
      message: "City selected successfully",
      city: {
        id: city.id,
        name: city.name,
        state: city.state,
        slug: city.slug,
      },
    });
  } catch (err) {
    next(err);
  }
}

// User Profile

async function getUserProfile(req, res, next) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ success: false, message: "Authentication required" });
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
        "city_id",
        "profile_image",
      ],
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const host = req.protocol + "://" + req.get("host");

    const profileImageUrl = user.profile_image || null;

    return res.json({
      success: true,
      data: {
        ...user.dataValues,
        profile_image: profileImageUrl,
      },
    });
  } catch (err) {
    next(err);
  }
}


async function updateUserProfile(req, res, next) {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const { first_name, last_name, phone, city_id, email } = req.body || {};

    const user = await User.findByPk(userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    const parseName = (value, fallback, label) => {
      if (value === undefined) return String(fallback || "").trim();
      if (typeof value !== "string") return null;
      const cleaned = value.trim();
      if (!cleaned || cleaned.length > 100) return null;
      return cleaned;
    };

    const finalFirstName = parseName(first_name, user.first_name, "first_name");
    const finalLastName = parseName(last_name, user.last_name, "last_name");

    if (finalFirstName === null || finalLastName === null) {
      return res.status(400).json({
        success: false,
        message: "First name and last name are required (max 100 characters each)",
      });
    }

    const updateData = {
      first_name: finalFirstName,
      last_name: finalLastName,
      full_name: `${finalFirstName} ${finalLastName}`.trim(),
    };

    if (email !== undefined) {
      if (typeof email !== "string") {
        return res.status(400).json({ success: false, message: "Invalid email" });
      }
      const cleanEmail = email.trim().toLowerCase();
      if (!cleanEmail) {
        return res.status(400).json({ success: false, message: "Invalid email" });
      }
      if (cleanEmail.length > 0) {
        if (
          cleanEmail.length > 150 ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)
        ) {
          return res.status(400).json({ success: false, message: "Invalid email" });
        }
        if (cleanEmail !== String(user.email || "").toLowerCase()) {
          const existing = await User.findOne({
            where: { email: cleanEmail, id: { [Op.ne]: userId } },
            attributes: ["id"],
          });
          if (existing) {
            return res.status(409).json({
              success: false,
              message: "Email is already in use",
            });
          }
        }
        updateData.email = cleanEmail;
      }
    }

    if (phone !== undefined) {
      if (phone === null) {
        updateData.phone = null;
      } else if (typeof phone !== "string") {
        return res.status(400).json({ success: false, message: "Invalid phone number" });
      } else {
        const cleanPhone = phone.trim();
        if (cleanPhone.length === 0) {
          updateData.phone = null;
        } else if (
          cleanPhone.length > 20 ||
          !/^\+?[0-9]{7,15}$/.test(cleanPhone.replace(/[\s-]/g, ""))
        ) {
          return res.status(400).json({ success: false, message: "Invalid phone number" });
        } else {
          updateData.phone = cleanPhone;
        }
      }
    }

    if (city_id !== undefined && city_id !== "") {
      const parsedCityId = parseStrictCityId(city_id);
      if (parsedCityId == null) {
        return res.status(400).json({ success: false, message: "Invalid city_id" });
      }
      const city = await City.findByPk(parsedCityId, { attributes: ["id"] });
      if (!city) {
        return res.status(400).json({ success: false, message: "Invalid city_id" });
      }
      updateData.city_id = parsedCityId;
    }

    if (req.file) {
      if (!req.file.buffer) {
        return res.status(400).json({
          success: false,
          message: "Invalid profile image upload",
        });
      }
      const magicCheck = validateFileBuffer(req.file.buffer, req.file.mimetype);
      if (!magicCheck.valid) {
        return res.status(400).json({
          success: false,
          message: magicCheck.reason || "Invalid profile image content",
        });
      }
      const uploaded = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            folder: "evntra/profile_images",
            allowed_formats: ["jpg", "jpeg", "png", "webp"],
            resource_type: "image",
            public_id: `profile_${req.user?.id || "anon"}_${crypto.randomBytes(12).toString("hex")}`,
          },
          (err, result) => {
            if (err) return reject(err);
            return resolve(result);
          }
        );
        stream.end(req.file.buffer);
      });
      if (!uploaded?.secure_url) {
        return res.status(500).json({
          success: false,
          message: "Profile image upload failed",
        });
      }
      updateData.profile_image = uploaded.secure_url;
    }

    try {
      await user.update(updateData);
    } catch (updateError) {
      if (updateError?.name === "SequelizeUniqueConstraintError") {
        return res.status(409).json({
          success: false,
          message: "Email is already in use",
        });
      }
      throw updateError;
    }

    await user.reload();

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      data: {
        id: user.id,
        first_name: user.first_name,
        last_name: user.last_name,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        city_id: user.city_id,
        profile_image: user.profile_image || null,
        role: user.role,
      },
    });
  } catch (error) {
    console.error("Profile update error:", error?.message || "unknown");
    return res.status(500).json({
      success: false,
      message: "Profile update failed",
    });
  }
}


async function getUserProfileStats(req, res) {
  try {
    const userId = req.user.id;

    // Fetch all paid orders of the user with event info
    const orders = await Order.findAll({
      where: { customer_id: userId, status: "PAID" },
      include: [
        {
          model: Event,
          as: "event",
          attributes: ["id", "title", "start_time", "end_time", "status"],
        },
      ],
      order: [["id", "DESC"]],
    });

    const now = new Date();

    const isAttended = (o) => {
      const event = o.event;
      if (!event) return false;
      if (String(event.status || "").toLowerCase() === "completed") return true;
      return event.end_time ? new Date(event.end_time) < now : false;
    };

    const isUpcoming = (o) => {
      const event = o.event;
      if (!event) return false;
      const status = String(event.status || "").toLowerCase();
      if (status === "completed" || status === "cancelled") return false;
      return event.end_time ? new Date(event.end_time) >= now : true;
    };

    // Tickets (each order = ticket)
    const tickets = orders.map((o) => ({
      ticketId: o.id,
      eventId: o.event_id,
      eventTitle: o.event?.title || "",
      price: Number(o.total_price),
      quantity: o.quantity,
      status: isAttended(o) ? "attended" : "booked",
    }));

    const ticketsPurchased = orders.reduce(
      (sum, o) => sum + (Number(o.quantity) || 0),
      0,
    );

    const totalSpent = orders.reduce(
      (sum, o) => sum + Number(o.total_price || 0),
      0,
    );

    // BOOKED EVENTS (group by event)
    const bookedEventsMap = new Map();
    orders.filter(isUpcoming).forEach((o) => {
      if (!o.event) return;
      if (!bookedEventsMap.has(o.event_id)) {
        bookedEventsMap.set(o.event_id, {
          id: o.event.id,
          title: o.event.title,
          date: o.event.start_time,
          status: "Upcoming",
          ticketCount: Number(o.quantity) || 0,
        });
      } else {
        bookedEventsMap.get(o.event_id).ticketCount += Number(o.quantity) || 0;
      }
    });
    const bookedEvents = Array.from(bookedEventsMap.values());

    // ATTENDED EVENTS (group by event)
    const attendedEventsMap = new Map();
    orders.filter(isAttended).forEach((o) => {
      if (!o.event) return;
      if (!attendedEventsMap.has(o.event_id)) {
        attendedEventsMap.set(o.event_id, {
          id: o.event.id,
          title: o.event.title,
          date: o.event.start_time,
        });
      }
    });
    const attendedEvents = Array.from(attendedEventsMap.values());

    return res.json({
      success: true,
      data: {
        bookedEventsCount: bookedEvents.length,
        ticketsPurchased,
        eventsAttended: attendedEvents.length,
        totalSpent,
        bookedEvents,
        tickets,
        attendedEvents,
      },
    });
  } catch (error) {
    console.error("User profile stats error:", error?.name || "Error");
    return res.status(500).json({
      success: false,
      message: "Failed to fetch user profile stats",
    });
  }
}

async function getAllUsers(req, res) {
  try {
    const users = await User.findAll({
      attributes: [
        "id",
        "first_name",
        "last_name",
        "full_name",
        "email",
        "phone",
        "role",
        "is_verified",
        "created_at",
      ],
      order: [["created_at", "DESC"]],
      limit: 1000,
    });

    return res.json({
      success: true,
      totalUsers: users.length,
      data: users,
    });
  } catch (error) {
    console.error("Error fetching users:", error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: "Failed to fetch users",
    });
  }
}

module.exports = {
  selectCity,
  getUserProfile,
  updateUserProfile,
  getUserProfileStats,
  getAllUsers,
};
