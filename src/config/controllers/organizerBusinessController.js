const { OrganizerBusinessInfo, User } = require('../models');

async function canAccessOrganizer(req, organizerId) {
  const oid = Number(organizerId);
  if (!Number.isSafeInteger(oid) || oid <= 0) return false;

  // Admins can inspect any organizer's business info.
  if (req.user?.role === 'admin') {
    const target = await User.findByPk(oid, { attributes: ['id', 'role'] });
    return Boolean(target);
  }

  // Organizers can access only their own record (organizer_id === user.id in ENVENZA).
  if (req.user?.role === 'organizer' && Number(req.user?.id) === oid) {
    return true;
  }

  return false;
}

function cleanString(value, max) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.slice(0, max);
}

// Create or Update Business Info
exports.upsertBusinessInfo = async (req, res) => {
  try {
    const oid = Number(req.params.organizerId);
    if (!Number.isSafeInteger(oid) || oid <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid organizerId' });
    }

    const { gst_number, pan_number, country, address } = req.body || {};

    if (!(await canAccessOrganizer(req, oid))) {
      return res.status(403).json({
        success: false,
        message: 'Not allowed to modify this organizer',
      });
    }

    const gst = cleanString(gst_number, 20);
    const pan = cleanString(pan_number, 15);
    const addr = cleanString(address, 500);
    const ctry = cleanString(country, 100) || 'India';

    if (gst && !/^[0-9A-Z]{15}$/.test(gst.toUpperCase())) {
      return res.status(400).json({ success: false, message: 'Invalid GST number' });
    }
    if (pan && !/^[0-9A-Z]{10}$/.test(pan.toUpperCase())) {
      return res.status(400).json({ success: false, message: 'Invalid PAN number' });
    }

    await OrganizerBusinessInfo.upsert({
      organizer_id: oid,
      gst_number: gst ? gst.toUpperCase() : null,
      pan_number: pan ? pan.toUpperCase() : null,
      country: ctry,
      address: addr,
    });

    return res.json({
      success: true,
      message: 'Business information saved successfully',
    });
  } catch (error) {
    console.error('BUSINESS INFO ERROR:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to save business information',
    });
  }
};

// Get Business Info
exports.getBusinessInfo = async (req, res) => {
  try {
    const oid = Number(req.params.organizerId);
    if (!Number.isSafeInteger(oid) || oid <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid organizerId' });
    }

    if (!(await canAccessOrganizer(req, oid))) {
      return res.status(403).json({
        success: false,
        message: 'Not allowed to view this organizer',
      });
    }

    const info = await OrganizerBusinessInfo.findOne({
      where: { organizer_id: oid },
    });

    return res.json({
      success: true,
      data: info,
    });
  } catch (error) {
    console.error('GET BUSINESS INFO ERROR:', error.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch business information',
    });
  }
};
