// src/controllers/mediaController.js
const AWS = require('aws-sdk');
const { EventMedia, Event } = require('../models');
const { v4: uuidv4 } = require('uuid');

const s3 = new AWS.S3({
  region: process.env.S3_REGION,
  accessKeyId: process.env.AWS_ACCESS_KEY_ID,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  signatureVersion: 'v4',
});

// Server-side allowlist only; never trust filename/client extension.
const CONTENT_TYPE_EXT = new Map([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['video/mp4', '.mp4'],
  ['video/quicktime', '.mov'],
]);

const KEY_PATTERN = /^events\/\d+\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|mp4|mov)$/;

function getExpiry() {
  const raw = parseInt(process.env.S3_SIGN_EXPIRATION || '300', 10);
  const val = Number.isFinite(raw) ? raw : 300;
  return Math.min(900, Math.max(60, val));
}

async function assertEventOwner(req, eventId) {
  if (!Number.isSafeInteger(eventId) || eventId <= 0) return { error: 400, message: 'Invalid event id' };

  const event = await Event.findByPk(eventId, { attributes: ['id', 'organizer_id'] });
  if (!event) return { error: 404, message: 'Event not found' };

  if (req.user?.role !== 'admin' && Number(event.organizer_id) !== Number(req.user?.id)) {
    return { error: 403, message: 'Not allowed to manage media for this event' };
  }
  return { event };
}

function assertS3Configured() {
  if (!process.env.S3_BUCKET || !process.env.S3_REGION || !process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) {
    return false;
  }
  return true;
}

/**
 * POST /api/media/sign-s3
 * Body: { event_id, contentType }
 */
async function signS3(req, res, next) {
  try {
    if (!assertS3Configured()) {
      return res.status(503).json({ success: false, message: 'Media storage is not configured' });
    }

    const eventId = Number(req.body?.event_id);
    const contentType = String(req.body?.contentType || '').toLowerCase().trim();

    const extension = CONTENT_TYPE_EXT.get(contentType);
    if (!extension) {
      return res.status(400).json({
        success: false,
        message: 'Unsupported content type. Allowed: JPEG, PNG, WebP, MP4, MOV',
      });
    }

    const ownership = await assertEventOwner(req, eventId);
    if (ownership.error) {
      return res.status(ownership.error).json({ success: false, message: ownership.message });
    }

    const key = `events/${eventId}/${uuidv4()}${extension}`;

    const uploadParams = {
      Bucket: process.env.S3_BUCKET,
      Key: key,
      Expires: getExpiry(),
      ContentType: contentType,
    };

    const uploadUrl = await s3.getSignedUrlPromise('putObject', uploadParams);
    const publicUrl = `https://${process.env.S3_BUCKET}.s3.${process.env.S3_REGION}.amazonaws.com/${key}`;

    return res.json({ uploadUrl, key, publicUrl });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/events/:id/media/complete
 */
async function completeMedia(req, res, next) {
  try {
    if (!assertS3Configured()) {
      return res.status(503).json({ success: false, message: 'Media storage is not configured' });
    }

    const eventId = Number(req.params.id);
    const ownership = await assertEventOwner(req, eventId);
    if (ownership.error) {
      return res.status(ownership.error).json({ success: false, message: ownership.message });
    }

    const {
      key,
      media_type = 'image',
      width = null,
      height = null,
      duration_seconds = null,
      thumbnail_url = null,
      mime_type = null,
    } = req.body || {};

    if (typeof key !== 'string' || !KEY_PATTERN.test(key) || !key.startsWith(`events/${eventId}/`)) {
      return res.status(400).json({ success: false, message: 'Invalid media key' });
    }

    if (!['image', 'video', 'banner'].includes(media_type)) {
      return res.status(400).json({ success: false, message: 'Invalid media_type' });
    }

    const numOrNull = (v, max) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 && n <= max ? n : undefined;
    };

    const w = numOrNull(width, 100000);
    const h = numOrNull(height, 100000);
    const duration = numOrNull(duration_seconds, 86400);

    if (w === undefined || h === undefined || duration === undefined) {
      return res.status(400).json({ success: false, message: 'Invalid media dimensions or duration' });
    }

    const cleanUrl = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const s = String(v).trim();
      return /^https:\/\//i.test(s) && s.length <= 1000 ? s : undefined;
    };

    const thumb = cleanUrl(thumbnail_url);
    if (thumb === undefined) {
      return res.status(400).json({ success: false, message: 'Invalid thumbnail_url' });
    }

    const cleanMime = mime_type ? String(mime_type).trim().slice(0, 100) : null;

    const publicUrl = `https://${process.env.S3_BUCKET}.s3.${process.env.S3_REGION}.amazonaws.com/${key}`;

    const media = await EventMedia.create({
      event_id: eventId,
      media_type,
      url: publicUrl,
      order_index: 0,
      width: w,
      height: h,
      duration_seconds: duration,
      thumbnail_url: thumb,
      mime_type: cleanMime,
      storage_provider: 's3',
      storage_path: key,
      transcoded: Boolean(duration),
    });

    return res.status(201).json(media);
  } catch (err) {
    return next(err);
  }
}

module.exports = { signS3, completeMedia };
