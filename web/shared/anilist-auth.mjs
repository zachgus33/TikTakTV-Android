// Shared by the callback page and the React settings screen. Only a pending
// sign-in for the selected profile may consume an authorization response.
export const ANILIST_AUTH_PREFIX = 'tiktaktv:anilist:auth:';
export const ANILIST_AUTH_CHANNEL = 'tiktaktv-anilist-auth';
const validState = value => typeof value === 'string' && /^[a-zA-Z0-9-]{16,128}$/.test(value);
const parse = value => { try { return JSON.parse(value); } catch { return null; } };
const keys = storage => Array.from({ length: storage.length }, (_, index) => storage.key(index))
  .filter(key => key?.startsWith(ANILIST_AUTH_PREFIX) && !key.endsWith(':result'));

export function cancelAniListAuth(state, storage = localStorage) {
  if (!validState(state)) return;
  storage.removeItem(ANILIST_AUTH_PREFIX + state);
  storage.removeItem(ANILIST_AUTH_PREFIX + state + ':result');
}
export function pendingAniListAuth(profileIndex, accountId, storage = localStorage, now = Date.now()) {
  let found = null;
  for (const key of keys(storage)) {
    const pending = parse(storage.getItem(key));
    if (!pending || !validState(pending.state) || !Number.isFinite(pending.expires) || pending.expires <= now) {
      storage.removeItem(key);storage.removeItem(key + ':result');continue;
    }
    if (pending.profileIndex === profileIndex && pending.accountId === accountId && (!found || pending.expires > found.expires)) found = pending;
  }
  return found;
}
export function beginAniListAuth(input, storage = localStorage, now = Date.now()) {
  const approval = new URL(input.verificationUri);
  if (!validState(input.state) || !Number.isInteger(input.profileIndex) || input.profileIndex < 1 ||
      typeof input.accountId !== 'string' || !input.accountId || input.accountId.length > 256 ||
      approval.protocol !== 'https:' || approval.hostname !== 'anilist.co' || !input.clientId) throw new Error('Invalid AniList sign-in.');
  const previous = pendingAniListAuth(input.profileIndex, input.accountId, storage, now);
  if (previous) cancelAniListAuth(previous.state, storage);
  const pending = { ...input, expires: now + 15 * 60000 };
  storage.setItem(ANILIST_AUTH_PREFIX + input.state, JSON.stringify(pending));
  return pending;
}
export function completeAniListAuth(params, storage = localStorage, now = Date.now()) {
  const state = params.get('state');
  if (!validState(state)) return 'invalid';
  const key = ANILIST_AUTH_PREFIX + state;
  const pending = parse(storage.getItem(key));
  if (!pending || pending.state !== state || !Number.isFinite(pending.expires) || pending.expires <= now) return 'manual';
  const token = params.get('access_token');
  const error = params.get('error');
  if (error) {
    storage.setItem(key + ':result', JSON.stringify({ state, error: 'AniList approval was cancelled or denied.', expires: now + 120000 }));
    return 'denied';
  }
  if (!token || token.length > 16384 || /\s/.test(token) || params.get('token_type') && !/^bearer$/i.test(params.get('token_type'))) return 'invalid';
  const seconds = Number(params.get('expires_in'));
  const expiresAt = Number.isFinite(seconds) && seconds > 0 ? now + seconds * 1000 : undefined;
  storage.setItem(key + ':result', JSON.stringify({ state, access_token: token, expires_at: expiresAt, expires: now + 120000 }));
  return 'received';
}
export function takeAniListResult(profileIndex, accountId, storage = localStorage, now = Date.now()) {
  const pending = pendingAniListAuth(profileIndex, accountId, storage, now);
  if (!pending) return null;
  const key = ANILIST_AUTH_PREFIX + pending.state + ':result';
  const result = parse(storage.getItem(key));
  if (!result) return null;
  if (result.state !== pending.state || !Number.isFinite(result.expires) || result.expires <= now) {
    storage.removeItem(key);return null;
  }
  cancelAniListAuth(pending.state, storage);
  return { ...result, client_id: pending.clientId };
}
