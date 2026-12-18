import { audit } from '@/lib/auth';
import { cone } from '@/lib/db';
import { HttpError, json, playerRoute } from '@/lib/http';
import { MAX_AVATAR_BYTES, removeAvatar, saveAvatar } from '@/lib/storage';

export const POST = playerRoute(async (req, { player, ctx }) => {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_AVATAR_BYTES + 64 * 1024) throw new HttpError(413, 'Images can be up to 2 MB.');
  let form: FormData;
  try { form = await req.formData(); } catch { throw new HttpError(400, 'Send the image as form data.'); }
  const file = form.get('image');
  if (!(file instanceof File)) throw new HttpError(400, 'Choose an image.');
  const url = await saveAvatar(file);
  await cone(ctx, `update core.players set avatar_url = $2, updated_at = now() where id = $1`, [player.id, url]);
  await removeAvatar(player.avatar_url);
  await audit(ctx, 'avatar_changed', 'player', player.id);
  return json({ avatar_url: url });
});

export const DELETE = playerRoute(async (_req, { player, ctx }) => {
  await cone(ctx, `update core.players set avatar_url = null, updated_at = now() where id = $1`, [player.id]);
  await removeAvatar(player.avatar_url);
  return json({ avatar_url: null });
});
