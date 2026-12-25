/**
 * Zero-dependency magic-byte signature validator for uploaded file buffers.
 * Prevents extension/MIME spoofing (e.g., HTML, PHP, EXE renamed to .jpg).
 */

const SIGNATURES = {
  jpeg: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  png: (buf) =>
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a,
  webp: (buf) =>
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP',
  pdf: (buf) =>
    buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-',
  mp4: (buf) =>
    buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp',
  mov: (buf) =>
    buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp',
  mkv: (buf) =>
    buf.length >= 4 &&
    buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3,
};

const MIME_TO_KIND = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
};

function hasActiveContentHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 2) return false;
  // Windows PE / DOS executable ("MZ")
  if (buf[0] === 0x4d && buf[1] === 0x5a) return true;
  // ELF binary
  if (buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) return true;
  // Shell script shebang
  if (buf[0] === 0x23 && buf[1] === 0x21) return true;
  const head = buf.subarray(0, Math.min(buf.length, 256)).toString('utf8').trimStart().toLowerCase();
  if (
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('<script') ||
    head.startsWith('<?php') ||
    head.startsWith('<svg')
  ) {
    return true;
  }
  return false;
}

function validateFileBuffer(buffer, expectedMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return { valid: false, reason: 'Empty or invalid file buffer' };
  }
  if (hasActiveContentHeader(buffer)) {
    return { valid: false, reason: 'Active/executable file content is not allowed' };
  }
  const kind = MIME_TO_KIND[String(expectedMime || '').toLowerCase()];
  if (!kind || !SIGNATURES[kind]) {
    return { valid: false, reason: 'Unsupported MIME type' };
  }
  if (!SIGNATURES[kind](buffer)) {
    return { valid: false, reason: `File content does not match declared type (${expectedMime})` };
  }
  return { valid: true, kind };
}

module.exports = { validateFileBuffer, hasActiveContentHeader, MIME_TO_KIND };
