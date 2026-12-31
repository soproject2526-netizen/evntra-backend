function getRuntimeStatus(startDate, endDate) {
  if (!startDate || !endDate) {
    return null;
  }

  const now = new Date();
  const start = new Date(startDate);
  const end = new Date(endDate);

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return null;
  }

  if (now < start) {
    return "UPCOMING";
  }

  if (now >= start && now <= end) {
    return "ACTIVE";
  }

  return "COMPLETED";
}

module.exports = { getRuntimeStatus };
