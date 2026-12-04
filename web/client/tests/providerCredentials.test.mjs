import assert from "node:assert/strict";
import test from "node:test";

import {
  decodeProviderCredentials,
  providerCredential,
  providerCredentialPayload,
  withProviderCredential,
  saveCredentialChange,
} from "../src/lib/providerCredentials.ts";

test("credential updates retain unknown providers and fields", () => {
  const rows = decodeProviderCredentials([
    {
      provider: "tmdb",
      credential_json: { api_key: "old", future_scope: "keep" },
    },
    {
      provider: "future-provider",
      credential_json: { token: "do-not-drop" },
    },
  ]);
  const next = withProviderCredential(rows, "tmdb", "api_key", " new ");
  assert.equal(providerCredential(next, "TMDB", "api_key"), "new");
  assert.equal(next[0].credentialJson.future_scope, "keep");
  assert.equal(next[1].credentialJson.token, "do-not-drop");
  assert.deepEqual(providerCredentialPayload(next)[1], {
    provider: "future-provider",
    credential_json: { token: "do-not-drop" },
  });
});

test("a missing official provider is added without mutating the input", () => {
  const rows = decodeProviderCredentials([]);
  const next = withProviderCredential(rows, "animeskip", "client_id", "client");
  assert.equal(rows.length, 0);
  assert.equal(providerCredential(next, "animeskip", "client_id"), "client");
});

test('simultaneous metadata and account saves preserve both complete credential records', async () => {
  let saved = [{ provider: 'future', credentialJson: { field: 'keep' } }];
  const read = async () => structuredClone(saved);
  const write = async rows => { await new Promise(resolve => setTimeout(resolve, 5));saved = structuredClone(rows); };
  await Promise.all([
    saveCredentialChange(1, read, write, rows => withProviderCredential(rows, 'tmdb', 'api_key', 'metadata-key')),
    saveCredentialChange(1, read, write, rows => rows.concat({ provider: 'tracking:anilist', credentialJson: { access_token: 'account-token' } })),
  ]);
  assert.equal(providerCredential(saved, 'tmdb', 'api_key'), 'metadata-key');
  assert.equal(providerCredential(saved, 'tracking:anilist', 'access_token'), 'account-token');
  assert.equal(saved[0].credentialJson.field, 'keep');
});

test('a failed credential write does not block a later save', async () => {
  const read = async () => [];
  const first = saveCredentialChange(2, read, async () => { throw new Error('Network unavailable'); }, rows => rows);
  const second = saveCredentialChange(2, read, async () => {}, rows => withProviderCredential(rows, 'tmdb', 'api_key', 'retry-key'));
  await assert.rejects(first, /Network unavailable/);
  assert.equal(providerCredential(await second, 'tmdb', 'api_key'), 'retry-key');
});
