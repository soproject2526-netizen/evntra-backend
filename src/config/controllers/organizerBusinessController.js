const { OrganizerBusinessInfo, sequelize, Sequelize } = require('../models');

async function canAccessOrganizer(req, organizerId) {
  const oid = Number(organizerId);
  if (!Number.isSafeInteger(oid) || oid <= 0) return false;

  const rows = await sequelize.query(
    'SELECT id, user_id FROM organizers WHERE id = :oid LIMIT 1',
    { replacements: { oid }, type: Sequelize.QueryTypes.SELECT },
  );
  const organizer = Array.isArray(rows) ? rows[0] : rows;
  if (!organizer) return false;

  if (req.user?.role === 'admin') return true;

  return Number(organizer.user_id) === Number(req.user?.id);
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
    const { organizerId } = req.params;
    const { gst_number, pan_number, country, address } = req.body || {};

    if (!(await canAccessOrganizer(req, organizerId))) {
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
      organizer_id: Number(organizerId),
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
    const { organizerId } = req.params;

    if (!(await canAccessOrganizer(req, organizerId))) {
      return res.status(403).json({
        success: false,
        message: 'Not allowed to view this organizer',
      });
    }

    const info = await OrganizerBusinessInfo.findOne({
      where: { organizer_id: Number(organizerId) },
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
