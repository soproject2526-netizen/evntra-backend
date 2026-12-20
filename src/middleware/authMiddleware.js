const { verifyToken } = require('../utils/jwt');
const { User } = require('../config/models');

/**
 * Strict Bearer authentication.
 * - Rejects malformed/missing headers, expired/tampered tokens and wrong algorithms.
 * - Loads the user from the database on every request so the current
 *   role/account state is authoritative (do not trust token claims alone).
 */
module.exports = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required',
      });
    }

    const token = authHeader.slice(7).trim();

    if (!token || token.split('.').length !== 3) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token',
      });
    }

    const decoded = verifyToken(token);

    if (!decoded || !decoded.id) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token',
      });
    }

    const user = await User.findByPk(decoded.id, {
      attributes: ['id', 'email', 'role', 'full_name', 'first_name', 'last_name'],
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token',
      });
    }

    req.user = user.toJSON();
    next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired token',
    });
  }
};
