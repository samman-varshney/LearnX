import crypto from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';

let configured = false;

function ensureConfigured() {
  if (configured) return;
  if (!env.cloudinaryUrl) {
    throw new Error('CLOUDINARY_URL is not configured in server environment.');
  }
  // cloudinary v2 reads CLOUDINARY_URL automatically, or we can parse it explicitly
  const parsed = new URL(env.cloudinaryUrl);
  cloudinary.config({
    cloud_name: parsed.hostname,
    api_key: decodeURIComponent(parsed.username),
    api_secret: decodeURIComponent(parsed.password),
    secure: true,
  });
  configured = true;
}

export function uploadPdfBufferToCloudinary(buffer, originalFilename) {
  ensureConfigured();
  const publicId = `${crypto.randomUUID()}-${originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        resource_type: 'raw',
        folder: 'learnx/pdfs',
        public_id: publicId,
        use_filename: false,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
        });
      }
    );
    stream.end(buffer);
  });
}

export async function deletePdfFromCloudinary(publicId) {
  if (!publicId || !env.cloudinaryUrl) return;
  ensureConfigured();
  try {
    await cloudinary.uploader.destroy(publicId, { resource_type: 'raw' });
  } catch (err) {
    console.warn(`[cloudinary] Failed to delete ${publicId}:`, err.message);
  }
}
