// Disabled by default. Never active in production.
module.exports = (req, res, next) => {
  if (process.env.NODE_ENV === 'production' || process.env.ENABLE_DEV_AUTH_BYPASS !== 'true') {
    return res.status(403).json({
      success: false,
      message: 'Forbidden',
    });
  }

  // Fake logged-in user for local testing only
  req.user = {
    id: 1, // MUST exist in users table
    name: 'Dev User',
    role: 'user',
  };
  next();
};
