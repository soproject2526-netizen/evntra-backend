const { verifyToken } = require('../utils/jwt');

/**
 * Optional authentication for public endpoints.
 * Never throws; invalid tokens are treated as logged-out.
 */
module.exports = (req, res, next) => {
  req.user = null;

  const header = req.headers.authorization;

  if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
    return next();
  }

  const token = header.slice(7).trim();

  if (!token) {
    return next();
  }

  try {
    const payload = verifyToken(token);
    if (payload && payload.id) {
      req.user = { id: payload.id, email: payload.email, role: payload.role };
    }
  } catch (e) {
    req.user = null;
  }

  next();
};
