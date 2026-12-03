
const { User } = require('../models');
const { comparePassword } = require('../../utils/hash');
const { signToken } = require('../../utils/jwt');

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
        'role'
      ]
    });

    // Do not reveal whether an email belongs to an Admin.
    if (
      !admin ||
      admin.role !== 'admin' ||
      typeof admin.password_hash !== 'string' ||
      !/^\$2[aby]\$/.test(admin.password_hash)
    ) {
      return res.status(401).json({
        success: false,
        message: 'Invalid admin credentials.'
      });
    }

    const passwordMatches = await comparePassword(
      password,
      admin.password_hash
    );

    if (!passwordMatches) {
      return res.status(401).json({
        success: false,
        message: 'Invalid admin credentials.'
      });
    }

    const token = signToken({
      id: admin.id,
      email: admin.email,
      role: admin.role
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
    console.error('Admin login error:', error);

    return res.status(500).json({
      success: false,
      message: 'Unable to process admin login.'
    });
  }
}

module.exports = {
  adminLogin
};
