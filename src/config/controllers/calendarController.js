const { Op } = require("sequelize");
const db = require("../models");

const Event = db.Event;
const City = db.City;
const EventMedia = db.EventMedia;

const startOfDay = (date) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
};

const endOfDay = (date) => {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
};

function parsePositiveInt(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseDateOnly(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

const MAX_RANGE_DAYS = 366;

module.exports = {
  /**
   * GET /api/calendar/events
   */
  async getCalendarEvents(req, res) {
    try {
      const { city_id, date_from, date_to } = req.query;

      const where = { status: "published" };

      if (city_id !== undefined) {
        const cid = parsePositiveInt(city_id);
        if (!cid) return res.status(400).json({ success: false, message: "Invalid city_id" });
        where.city_id = cid;
      }

      if (date_from !== undefined || date_to !== undefined) {
        const from = parseDateOnly(date_from);
        const to = parseDateOnly(date_to);
        if (!from || !to) {
          return res.status(400).json({ success: false, message: "Invalid date range" });
        }
        const fromDay = startOfDay(from);
        const toDay = endOfDay(to);
        if (fromDay > toDay) {
          return res.status(400).json({ success: false, message: "Invalid date range" });
        }
        if ((toDay - fromDay) / (24 * 60 * 60 * 1000) > MAX_RANGE_DAYS) {
          return res.status(400).json({ success: false, message: "Date range too large" });
        }
        where.start_time = { [Op.between]: [fromDay, toDay] };
      }

      const events = await Event.findAll({
        where,
        include: [
          { model: City, as: "city", attributes: ["id", "name"] },
          { model: EventMedia, as: "media", attributes: ["url"], required: false },
        ],
        order: [["start_time", "ASC"]],
        limit: 500,
      });

      const grouped = {};

      events.forEach((event) => {
        const dateKey = new Date(event.start_time).toISOString().split("T")[0];
        if (!grouped[dateKey]) grouped[dateKey] = [];
        grouped[dateKey].push({
          id: event.id,
          title: event.title,
          city: event.city,
          media: event.media,
          start_time: event.start_time,
        });
      });

      return res.status(200).json({ success: true, data: grouped });
    } catch (error) {
      console.error("Calendar Events Error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Failed to load calendar events",
      });
    }
  },

  /**
   * GET /api/calendar/month
   */
  async getCalendarMonth(req, res) {
    try {
      const { month, year, city_id } = req.query;

      const monthNum = Number(month);
      const yearNum = Number(year);

      if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
        return res.status(400).json({ success: false, message: "Invalid month" });
      }
      if (!Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
        return res.status(400).json({ success: false, message: "Invalid year" });
      }

      const start = new Date(yearNum, monthNum - 1, 1, 0, 0, 0);
      const end = new Date(yearNum, monthNum, 0, 23, 59, 59, 999);

      const where = {
        status: "published",
        start_time: { [Op.between]: [start, end] },
      };

      if (city_id !== undefined) {
        const cid = parsePositiveInt(city_id);
        if (!cid) return res.status(400).json({ success: false, message: "Invalid city_id" });
        where.city_id = cid;
      }

      const events = await Event.findAll({
        attributes: ["start_time"],
        where,
        limit: 2000,
      });

      const dates = [
        ...new Set(events.map((e) => new Date(e.start_time).toISOString().split("T")[0])),
      ];

      return res.status(200).json({ success: true, dates });
    } catch (error) {
      console.error("Calendar Month Error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Failed to load calendar month",
      });
    }
  },

  /**
   * GET /api/calendar/date/:date
   */
  async getEventsByDate(req, res) {
    try {
      const parsed = parseDateOnly(req.params.date);
      if (!parsed) {
        return res.status(400).json({ success: false, message: "Invalid date" });
      }

      const events = await Event.findAll({
        where: {
          status: "published",
          start_time: { [Op.between]: [startOfDay(parsed), endOfDay(parsed)] },
        },
        include: [
          { model: City, as: "city", attributes: ["name"] },
          { model: EventMedia, as: "media", attributes: ["url"], required: false },
        ],
        order: [["start_time", "ASC"]],
        limit: 200,
      });

      return res.status(200).json({ success: true, data: events });
    } catch (error) {
      console.error("Events By Date Error:", error.message);
      return res.status(500).json({
        success: false,
        message: "Failed to load events for date",
      });
    }
  },
};
