// Finds out what a file really is from its first bytes ("magic numbers"), instead of trusting the
// name or the Content-Type the browser sent. A renamed run.exe -> photo.png is caught here.
//
// Only the types the support chat accepts are known (requirement 13, and the database rule
// support_attachments_mime_type_check): PDF, JPEG/PNG/GIF/WebP images, MP4/WebM/QuickTime videos.
// Anything else gives null.

function startsWith(buffer, bytes, offset = 0) {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((byte, i) => buffer[offset + i] === byte);
}

function ascii(text) {
  return [...text].map((char) => char.charCodeAt(0));
}

// "ftyp" boxes are used by MP4, QuickTime, but also by HEIC/AVIF photos and M4A audio. The brand
// right after "ftyp" says which one it is, so only video brands are accepted.
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'mp71',
  'avc1',
  'M4V ',
  'M4VH',
  'M4VP',
  'MSNV',
  'dash',
  'mmp4',
]);

function detectFtyp(buffer) {
  if (!startsWith(buffer, ascii('ftyp'), 4) || buffer.length < 12) return null;
  const brand = buffer.toString('latin1', 8, 12);
  if (brand === 'qt  ') return { mimeType: 'video/quicktime', extension: '.mov' };
  if (MP4_BRANDS.has(brand)) return { mimeType: 'video/mp4', extension: '.mp4' };
  return null;
}

// WebM is a Matroska (EBML) file whose DocType is "webm". The DocType is near the start.
function detectWebm(buffer) {
  if (!startsWith(buffer, [0x1a, 0x45, 0xdf, 0xa3])) return null;
  const head = buffer.subarray(0, 64).toString('latin1');
  return head.includes('webm') ? { mimeType: 'video/webm', extension: '.webm' } : null;
}

function detectFileType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;

  if (startsWith(buffer, ascii('%PDF-'))) return { mimeType: 'application/pdf', extension: '.pdf' };
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return { mimeType: 'image/jpeg', extension: '.jpg' };
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { mimeType: 'image/png', extension: '.png' };
  }
  if (startsWith(buffer, ascii('GIF87a')) || startsWith(buffer, ascii('GIF89a'))) {
    return { mimeType: 'image/gif', extension: '.gif' };
  }
  if (startsWith(buffer, ascii('RIFF')) && startsWith(buffer, ascii('WEBP'), 8)) {
    return { mimeType: 'image/webp', extension: '.webp' };
  }
  return detectFtyp(buffer) ?? detectWebm(buffer);
}

module.exports = { detectFileType };
