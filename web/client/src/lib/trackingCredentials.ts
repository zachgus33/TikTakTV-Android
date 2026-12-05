import { blobTypedValue, withBlobTypedValue, recordOf, type SettingsBlob } from './settingsBlob.ts';
import type { ProviderCredentialRow } from './providerCredentials.ts';

const feature = 'tiktaktv_tracking';
const ids = new Set(['trakt','simkl','mdblist','anilist','wetrakr','publicmetadb']);

// The account credential RPC has a fixed provider allowlist. Tracking OAuth
// accounts live in a dedicated profile feature, never invented credential rows.
export function trackingCredentials(blob: SettingsBlob): ProviderCredentialRow[] {
  const raw = blobTypedValue(blob, feature, 'connections', 'string', '{}');
  const parsed: unknown = JSON.parse(raw);
  return Object.entries(recordOf(parsed)).filter(([id]) => ids.has(id)).map(([id,value]) => ({
    provider: 'tracking:' + id, credentialJson: recordOf(value)
  }));
}

export function withTrackingCredential(blob: SettingsBlob, id: string, connection: Record<string,unknown>): SettingsBlob {
  if (!ids.has(id)) throw new Error('Unknown tracking service.');
  const raw = blobTypedValue(blob, feature, 'connections', 'string', '{}');
  const connections = recordOf(JSON.parse(raw));
  return withBlobTypedValue(blob, feature, 'connections', 'string', JSON.stringify({...connections,[id]:connection}));
}

export function mergeTrackingCredentials(rows: ProviderCredentialRow[], blob: SettingsBlob): ProviderCredentialRow[] {
  const saved = trackingCredentials(blob);
  const names = new Set(saved.map(row=>row.provider));
  return [...rows.filter(row=>!names.has(row.provider)),...saved];
}

export function accountCredentialRows(rows: ProviderCredentialRow[]): ProviderCredentialRow[] {
  return rows.filter(row=>!row.provider.startsWith('tracking:'));
}
