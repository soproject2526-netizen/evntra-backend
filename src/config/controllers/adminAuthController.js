
const { User } = require('../models');
const { comparePassword } = require('../../utils/hash');
const { signToken } = require('../../utils/jwt');
const auditLog = require('../../utils/auditLog');
const { verifyTotpCode } = require('../../utils/totp');

const DEMO_HASH = '$2b$12$4rxP/A0mS.834hNL5.uOie0h9gjHVAoKHiTNK6aju1l/Okr6tG1bG';

async function adminLogin(req, res) {
  try {
    const email = String(req.body?.email || '')
      .trim()
      .toLowerCase();

    const password = req.body?.password;

    if (!email || typeof password !== 'string' || !password) {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    const admin = await User.findOne({
      where: { email },
      attributes: [
        'id',
        'first_name',
        'last_name',
        'full_name',
        'email',
        'password_hash',
        'role',
        'status',
        'token_version',
        'mfa_enabled',
        'mfa_secret'
      ]
    });

    const isAdminWithHash =
      !!admin &&
      admin.role === 'admin' &&
      typeof admin.password_hash === 'string' &&
      /^\$2[aby]\$/.test(admin.password_hash);

    // Equalize timing whether or not the email belongs to an Admin
    // and do not reveal which condition failed.
    let passwordMatches = false;
    try {
      passwordMatches = await comparePassword(
        password,
        isAdminWithHash ? admin.password_hash : DEMO_HASH
      );
    } catch (e) {
      passwordMatches = false;
    }

    if (!isAdminWithHash || !passwordMatches) {
      auditLog({
        actorRole: 'admin',
        action: 'ADMIN_LOGIN',
        targetType: 'ADMIN',
        targetId: admin?.id ?? null,
        outcome: 'failure',
        requestId: req.headers['x-request-id'],
      });
      return res.status(401).json({
        success: false,
        message: 'Invalid admin credentials.'
      });
    }

    if (admin.status === 'suspended' || admin.status === 'deleted') {
      return res.status(403).json({ success: false, message: 'Admin account is disabled or suspended.' });
    }

    if (process.env.ADMIN_MFA_REQUIRED === 'true' && !admin.mfa_enabled) {
      return res.status(403).json({ success: false, message: 'Admin MFA enrollment is required.' });
    }

    if (admin.mfa_enabled && !admin.mfa_secret) {
      return res.status(403).json({ success: false, message: 'Admin MFA configuration is incomplete.' });
    }

    if (admin.mfa_enabled && admin.mfa_secret) {
      const mfaCode = String(req.body?.mfa_code || '').trim();
      if (!verifyTotpCode(admin.mfa_secret, mfaCode)) {
        auditLog({
          actorId: admin.id,
          actorRole: 'admin',
          action: 'ADMIN_LOGIN_MFA',
          targetType: 'ADMIN',
          targetId: admin.id,
          outcome: 'failure',
          requestId: req.headers['x-request-id'],
        });
        return res.status(401).json({ success: false, message: 'Valid MFA code is required.' });
      }
    }

    const token = signToken({
      id: admin.id,
      email: admin.email,
      role: admin.role,
      tv: Number(admin.token_version || 0)
    });

    auditLog({
      actorId: admin.id,
      actorRole: 'admin',
      action: 'ADMIN_LOGIN',
      targetType: 'ADMIN',
      targetId: admin.id,
      outcome: 'success',
      requestId: req.headers['x-request-id'],
    });

    return res.status(200).json({
      success: true,
      message: 'Admin login successful.',
      token,
      admin: {
        id: admin.id,
        first_name: admin.first_name,
        last_name: admin.last_name,
        full_name: admin.full_name,
        email: admin.email,
        role: admin.role
      }
    });

  } catch (error) {
    console.error('Admin login error:', error?.name || "Error");

    return res.status(500).json({
      success: false,
      message: 'Unable to process admin login.'
    });
  }
}

module.exports = {
  adminLogin
};
