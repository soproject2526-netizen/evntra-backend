module.exports = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  if (req.user.role !== "organizer") {
    return res.status(403).json({
      success: false,
      message: "Organizer access only",
    });
  }

  next();
};
