const { City } = require('../models');

async function listCities(req, res, next) {
  try {
    const cities = await City.findAll({
      order: [['name', 'ASC']],
      attributes: ['id','name','state','slug']
    });
    res.json({ success: true, data: cities });
  } catch (err) {
    next(err);
  }
}

module.exports = { listCities };
