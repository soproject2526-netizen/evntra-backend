module.exports = (err, req, res, next) => {
  // Multer upload errors -> client errors, never 500
  if (err && err.name === 'MulterError') {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      success: false,
      message: status === 413 ? 'File too large' : 'Invalid upload',
    });
  }

  // Body-parser errors
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'Payload Too Large' });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Bad Request' });
  }

  let status = Number(err?.status) || Number(err?.statusCode) || 500;
  if (!Number.isInteger(status) || status < 400 || status > 599) status = 500;

  // Log only safe error metadata server-side; never log request bodies, tokens,
  // PII or raw database error messages (which can echo duplicate values).
  if (status >= 500) {
    const safeDetails = {
      name: err?.name || 'Error',
      code: err?.code || err?.parent?.code || undefined,
    };
    console.error('Unhandled error:', JSON.stringify(safeDetails));
  }

  const isProduction = process.env.NODE_ENV === 'production';

  let message = 'Internal Server Error';

  if (status === 400) message = 'Bad Request';
  else if (status === 401) message = 'Unauthorized';
  else if (status === 403) message = 'Forbidden';
  else if (status === 404) message = 'Not Found';
  else if (status === 409) message = 'Conflict';
  else if (status === 413) message = 'Payload Too Large';
  else if (status === 429) message = 'Too Many Requests';
  else if (!isProduction && err?.message) message = err.message;

  if (res.headersSent) {
    return next(err);
  }

  return res.status(status).json({
    success: false,
    message,
  });
};
