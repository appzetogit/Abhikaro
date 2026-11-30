import multer from 'multer';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { compressImage } from './imageOptimizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendDir = path.resolve(__dirname, '../..');

// In-memory storage; uploadToLocal writes the buffer to public/uploads
const storage = multer.memoryStorage();

// Generic file filter for common image/video mime types
const fileFilter = (req, file, cb) => {
  const allowedMimeTypes = [
    // images
    'image/jpeg',
    'image/jpg', // non-standard, sent by some Android galleries
    'image/heic', // iPhone / newer Android camera default; Cloudinary accepts it
    'image/heif',
    'image/png',
    'image/webp',
    'image/gif',
    'image/svg+xml',
    // videos
    'video/mp4',
    'video/quicktime',
    'video/x-msvideo',
    'video/x-matroska'
  ];

  if (allowedMimeTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Unsupported file type. Please upload an image or video.'));
  }
};

export const uploadMiddleware = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 50 * 1024 * 1024 // 50MB for video/GIF/images
  }
});

export const uploadsRoot = path.join(backendDir, 'public', 'uploads');

/**
 * Map "/uploads/a/b.jpg" (or "a/b.jpg") to an absolute path inside public/uploads.
 * Returns null for anything that escapes the uploads folder.
 */
export function resolveUploadPath(relPath = '') {
  let decoded;
  try { decoded = decodeURIComponent(String(relPath)); } catch { return null; }
  const clean = decoded.replace(/^\/?uploads\//, '').replace(/^\/+/, '');
  if (!clean) return null;
  const abs = path.resolve(uploadsRoot, clean);
  return abs.startsWith(uploadsRoot + path.sep) ? abs : null;
}

// Clients turn the relative upload path into an absolute URL with their own API origin and send it
// back on save; from a local dev backend that is http://localhost:5001/uploads/... — broken on live,
// since local and live share the DB. Rewrite such URLs to PUBLIC_API_BASE_URL (or keep them relative).
const LOCAL_UPLOAD_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?(?=\/uploads\/)/i;

export function fixLocalUploadUrls(value, publicOrigin = (process.env.PUBLIC_API_BASE_URL || '').replace(/\/+$/, '').replace(/\/api$/, '')) {
  if (typeof value === 'string') return value.replace(LOCAL_UPLOAD_ORIGIN, publicOrigin);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = fixLocalUploadUrls(value[i], publicOrigin);
  } else if (value && typeof value === 'object' && !Buffer.isBuffer(value)) {
    for (const k of Object.keys(value)) value[k] = fixLocalUploadUrls(value[k], publicOrigin);
  }
  return value;
}

/**
 * Local↔server image sync: push a freshly written upload to the other backend.
 * Active only where UPLOADS_SYNC_ORIGIN + UPLOADS_SYNC_SECRET are set (local dev).
 * ponytail: fire-and-log, no retry queue; scripts/pushUploadsToServer.js backfills misses.
 */
export async function pushUploadToSyncOrigin(relativeUrl, buffer) {
  const origin = process.env.UPLOADS_SYNC_ORIGIN;
  const secret = process.env.UPLOADS_SYNC_SECRET;
  if (!origin || !secret) return;
  try {
    const res = await fetch(`${origin.replace(/\/+$/, '')}/api/uploads-sync?path=${encodeURIComponent(relativeUrl)}`, {
      method: 'POST',
      headers: { 'x-sync-secret': secret, 'Content-Type': 'application/octet-stream' },
      body: buffer,
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) console.warn(`⚠️  Upload sync failed (${res.status}) for ${relativeUrl}`);
  } catch (err) {
    console.warn(`⚠️  Upload sync error for ${relativeUrl}:`, err.message);
  }
}

/**
 * Upload a file to local storage instead of Cloudinary.
 * @param {Buffer} buffer - File buffer
 * @param {Object} options - Upload options (folder, etc.)
 * @returns {Promise<Object>} Local upload result object mimicking Cloudinary response
 */
export function uploadToLocal(buffer, options = {}) {
  return new Promise(async (resolve, reject) => {
    try {
      if (!buffer || !Buffer.isBuffer(buffer)) {
        return reject(new Error('Invalid buffer provided'));
      }
      if (buffer.length === 0) {
        return reject(new Error('Empty buffer provided'));
      }

      const folder = options.folder || 'uploads';
      const isVideo = options.resource_type === 'video' || options.isVideo === true;
      const isGif = options.format === 'gif' || options.mimeType === 'image/gif';

      // ── Image/Media compression step ─────────────────────────────────────────
      let finalBuffer = buffer;
      let fileExtension = isVideo ? (options.format || 'mp4') : (isGif ? 'gif' : (options.format || 'jpg'));

      if (!isVideo && !isGif) {
        try {
          const compressed = await compressImage(buffer, { folder, isVideo: false });
          finalBuffer = compressed.buffer;
          fileExtension = compressed.extension;
        } catch (compErr) {
          // Non-fatal: fall back to raw buffer if compression errors out
          console.warn('⚠️  Compression skipped, using raw buffer:', compErr.message);
          fileExtension = options.format || 'jpg';
        }
      }
      // ────────────────────────────────────────────────────────────────────────

      const targetDir = path.join(backendDir, 'public', 'uploads', folder);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      const uniqueId = Date.now() + '_' + Math.random().toString(36).substring(2, 11);
      const filename = `${options.public_id ? path.basename(options.public_id) : uniqueId}.${fileExtension}`;
      const filepath = path.join(targetDir, filename);

      fs.writeFile(filepath, finalBuffer, async (err) => {
        if (err) {
          console.error('❌ Local file write error:', err);
          return reject(err);
        }

        const relativeUrl = `/uploads/${folder}/${filename}`;
        console.log('✅ Local upload successful:', relativeUrl);
        await pushUploadToSyncOrigin(relativeUrl, finalBuffer);

        resolve({
          secure_url: relativeUrl,
          url: relativeUrl,
          public_id: `${folder}/${filename.replace('.' + fileExtension, '')}`,
          resource_type: isVideo ? 'video' : 'image',
          bytes: finalBuffer.length,
          format: fileExtension
        });
      });
    } catch (error) {
      console.error('❌ Error in uploadToLocal:', error);
      reject(error);
    }
  });
}

// Uploads always go to local disk (public/uploads). Name kept so existing callers need no change.
export const uploadToCloudinary = uploadToLocal;

// Uploaded files on disk are NEVER deleted (server images must survive any delete/replace;
// DB is shared between local and server, so another record may still point at the file).
// ponytail: orphans accumulate on disk; add a referenced-file sweep if disk space ever matters.
export async function deleteFromCloudinary(publicId) {
  if (publicId) console.log(`📌 Keeping local file (delete disabled): ${publicId}`);
  return { result: 'ok' };
}
