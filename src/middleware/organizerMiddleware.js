const { sequelize, Sequelize } = require("../config/models");

module.exports = async (req, res, next) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const organizer = await sequelize.query(
      `SELECT id, user_id FROM organizers WHERE user_id = :uid LIMIT 1`,
      {
        replacements: { uid: req.user?.id },
        type: Sequelize.QueryTypes.SELECT,
      },
    );

    const row = Array.isArray(organizer) ? organizer[0] : organizer;

    if (!row) {
      return res.status(403).json({
        message: "Organizer access required",
      });
    }

    req.organizer = row;
    next();
  } catch (error) {
    return res.status(500).json({ message: "Unable to verify organizer access" });
  }
};
