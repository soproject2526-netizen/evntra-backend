const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_ALGORITHM = 'HS256';
const JWT_ISSUER = process.env.JWT_ISSUER || 'envenza-api';
const JWT_AUDIENCE = process.env.JWT_AUDIENCE || 'envenza-clients';

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET is not configured');
}

if (JWT_SECRET.length < 32) {
  // Do not crash production if the configured secret is shorter than recommended;
  // warn so operators can rotate it to a 32+ character secret.
  console.warn('WARNING: JWT_SECRET is shorter than the recommended 32 characters');
}

function signToken(payload, expiresIn = process.env.JWT_EXPIRES_IN || '24h') {
  return jwt.sign(payload, JWT_SECRET, {
    algorithm: JWT_ALGORITHM,
    expiresIn,
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET, {
    algorithms: [JWT_ALGORITHM],
    issuer: JWT_ISSUER,
    audience: JWT_AUDIENCE,
  });
}

module.exports = { signToken, verifyToken };
