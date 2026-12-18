// Profile images. Uploads are decoded and re-encoded by sharp (so only real images are kept, and metadata is dropped),
// cropped to a 256 px square WebP, and stored under UPLOAD_DIR. Swap this file for S3 or R2 in production.
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { HttpError } from './http';

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
export const uploadDir = () => resolve(process.env.UPLOAD_DIR ?? './uploads');
export const AVATAR_PREFIX = '/media/avatars/';

export async function saveAvatar(file: File): Promise<string> {
  if (file.size > MAX_AVATAR_BYTES) throw new HttpError(413, 'Images can be up to 2 MB.');
  if (!['image/jpeg', 'image/png'].includes(file.type)) throw new HttpError(415, 'Use a JPG or PNG image.');
  const input = Buffer.from(await file.arrayBuffer());
  let meta;
  try { meta = await sharp(input, { limitInputPixels: 40_000_000 }).metadata(); } catch { throw new HttpError(415, 'That file is not a readable image.'); }
  if (!meta.format || !['jpeg', 'png'].includes(meta.format)) throw new HttpError(415, 'Use a JPG or PNG image.');
  const out = await sharp(input, { limitInputPixels: 40_000_000 }).rotate().resize(256, 256, { fit: 'cover', position: 'attention' })
    .webp({ quality: 82 }).toBuffer();
  const name = `${randomUUID()}.webp`;
  await mkdir(join(uploadDir(), 'avatars'), { recursive: true });
  await writeFile(join(uploadDir(), 'avatars', name), out);
  return AVATAR_PREFIX + name;
}

export async function removeAvatar(url: string | null) {
  if (!url?.startsWith(AVATAR_PREFIX)) return;
  const name = url.slice(AVATAR_PREFIX.length);
  if (!/^[0-9a-f-]{36}\.webp$/.test(name)) return;
  await unlink(join(uploadDir(), 'avatars', name)).catch(() => {});
}
