const { verifyToken } = require('../utils/jwt');
const { User } = require('../config/models');

/**
 * Strict Bearer authentication.
 * - Rejects malformed/missing headers, expired/tampered tokens and wrong algorithms.
 * - Loads the user from the database on every request so role, status,
 *   and token_version are authoritative.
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
      attributes: [
        'id',
        'email',
        'role',
        'full_name',
        'first_name',
        'last_name',
        'status',
        'token_version',
      ],
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token',
      });
    }

    const userData = typeof user.toJSON === 'function' ? user.toJSON() : user;

    if (userData.status === 'suspended' || userData.status === 'deleted') {
      return res.status(403).json({
        success: false,
        message: 'Account is disabled or suspended',
      });
    }

    if (
      userData.token_version !== undefined &&
      Number(decoded.tv ?? 0) !== Number(userData.token_version)
    ) {
      return res.status(401).json({
        success: false,
        message: 'Session has been revoked',
      });
    }

    req.user = userData;
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: 'Invalid or expired token',
    });
  }
};
