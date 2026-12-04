import test from 'node:test';
import assert from 'node:assert/strict';
import { beginAniListAuth, pendingAniListAuth, completeAniListAuth, takeAniListResult, cancelAniListAuth } from '../../shared/anilist-auth.mjs';
import { integrationGateway } from '../../server/integrations.mjs';

function storage() {
  const data = new Map();
  return { get length() { return data.size; }, key: index => [...data.keys()][index] ?? null,
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key) };
}
const pending = { state: '12345678-1234-1234-1234-123456789abc', profileIndex: 1, accountId: 'owner', clientId: 'own-client',
  verificationUri: 'https://anilist.co/api/v2/oauth/authorize?client_id=own-client' };
const reply = (state = pending.state) => new URLSearchParams({ state, access_token: 'fixture-token', token_type: 'Bearer', expires_in: '3600' });

test('AniList handoff survives closing the original tab and is consumed once by its own profile', () => {
  const store = storage();
  beginAniListAuth(pending, store, 1000);
  assert.equal(completeAniListAuth(reply(), store, 2000), 'received');
  assert.equal(takeAniListResult(2, 'owner', store, 3000), null);
  assert.equal(takeAniListResult(1, 'another-account', store, 3000), null);
  const result = takeAniListResult(1, 'owner', store, 3000);
  assert.equal(result.access_token, 'fixture-token');
  assert.equal(result.client_id, 'own-client');
  assert.equal(result.expires_at, 3602000);
  assert.equal(takeAniListResult(1, 'owner', store, 3000), null);
  assert.equal(store.length, 0);
});
test('AniList rejects unknown, cancelled, expired, malformed and replayed state', () => {
  const store = storage();beginAniListAuth(pending, store, 1000);
  assert.equal(completeAniListAuth(reply('11111111-1111-1111-1111-111111111111'), store, 2000), 'manual');
  assert.equal(takeAniListResult(1, 'owner', store, 2000), null);
  assert.equal(completeAniListAuth(new URLSearchParams({ state: pending.state, access_token: 'bad token' }), store, 2000), 'invalid');
  cancelAniListAuth(pending.state, store);
  assert.equal(completeAniListAuth(reply(), store, 2000), 'manual');
  beginAniListAuth(pending, store, 1000);
  assert.equal(completeAniListAuth(reply(), store, 1000000), 'manual');
  assert.equal(pendingAniListAuth(1, 'owner', store, 1000000), null);
  assert.equal(store.length, 0);
});
test('AniList denial and stale temporary tokens do not create connections', () => {
  const store = storage();beginAniListAuth(pending, store, 1000);
  assert.equal(completeAniListAuth(new URLSearchParams({ state: pending.state, error: 'access_denied' }), store, 2000), 'denied');
  assert.match(takeAniListResult(1, 'owner', store, 3000).error, /cancelled or denied/);
  beginAniListAuth(pending, store, 1000);completeAniListAuth(reply(), store, 2000);
  assert.equal(takeAniListResult(1, 'owner', store, 123000), null);
});
test('AniList website uses the existing production registration without confusing it with TV', async () => {
  const request = origin => new Request(origin + '/api/integrations', { method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'begin', provider: 'anilist', state: pending.state }) });
  for (const origin of ['https://www.tiktaktv.me','http://127.0.0.1:8000']) {
    const response = await integrationGateway(request(origin), { env: { ANILIST_CLIENT_ID: 'own-client',
      ANILIST_REDIRECT_URI: 'https://www.tiktaktv.me/anilist-callback.html', ANILIST_PIN_CLIENT_ID: 'own-pin-app' } });
    assert.equal(response.status, 200);
    const body = await response.json();
    const url = new URL(body.verification_uri);
    assert.equal(url.searchParams.get('redirect_uri'), 'https://www.tiktaktv.me/anilist-callback.html');
    assert.equal(url.searchParams.get('state'), pending.state);
    assert.equal(body.automatic, origin.startsWith('https://www'));
    const pin = new URL(body.token_uri);
    assert.equal(pin.searchParams.get('client_id'), 'own-pin-app');
    assert.equal(pin.searchParams.get('redirect_uri'), 'https://anilist.co/api/v2/oauth/pin');
  }
  for (const redirect of ['https://attacker.invalid/callback', 'https://www.tiktaktv.me/anilist-tv-callback.html',
    'http://localhost/other', 'https://www.tiktaktv.me/anilist-callback.html?return=https://attacker.invalid']) {
    const response = await integrationGateway(request('http://localhost'), { env: { ANILIST_CLIENT_ID: 'own-client', ANILIST_REDIRECT_URI: redirect } });
    assert.equal(response.status, 409);
  }
});
