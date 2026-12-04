import { blobTypedValue, withBlobTypedValue, type SettingsBlob } from './settingsBlob.ts';

// Both clients use the TV settings row for this one portable feature. Ordinary
// web/mobile display and playback preferences keep their existing platform rows.
export const SHARED_SETUP_FEATURE = 'tiktaktv_shared_setup';
export const SHARED_SETUP_KEY = 'document';
export const SETUP_SECTIONS = ['addons', 'collections', 'torbox', 'liveTv'] as const;
export type SetupSection = typeof SETUP_SECTIONS[number];
export type PortableSetup = Partial<Record<SetupSection, unknown>>;
export type SharedSetup = { version: 1; ownerId: string; revision: string; setup: PortableSetup };

export function portableSetup(input: unknown): PortableSetup {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid shared setup.');
  const data = input as Record<string, unknown>;
  if (Object.keys(data).some(key => !SETUP_SECTIONS.includes(key as SetupSection))) throw new Error('Unknown setup category.');
  const result: PortableSetup = { ...data };
  if (result.liveTv && typeof result.liveTv === 'object' && !Array.isArray(result.liveTv)) {
    const live = { ...result.liveTv as Record<string, unknown> };
    result.liveTv = live;
    // Guide listings and download timestamps are a device cache, not setup.
    delete live.programs; delete live.guideUpdatedAt; delete live.guideSchema;
    if (live.xtream || typeof live.playlistUrl === 'string' && live.playlistUrl) {
      live.channels = []; // Rebuilt from the provider on a new device; never upload a 56k-channel cache.
      live.hydrateFromSources = true;
    }
    if (live.nativeSettings && typeof live.nativeSettings === 'object') {
      live.nativeSettings = Object.fromEntries(Object.entries(live.nativeSettings).filter(([key]) =>
        !['vpn_profiles_v1','device_settings_v1'].includes(key) &&
        (key.startsWith('tv_setting_v1_multiview_') || !['usenet_','tv_setting_v1_','mobile_setting_v1_','seek_thumbs_','subtitle_sync_'].some(prefix=>key.startsWith(prefix)))));
    }
  }
  if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 8 * 1024 * 1024) throw new Error('Shared setup exceeds the size limit.');
  return structuredClone(result);
}

export function sharedSetupFromBlob(blob: SettingsBlob | null, ownerId: string): SharedSetup | null {
  const raw = blobTypedValue(blob, SHARED_SETUP_FEATURE, SHARED_SETUP_KEY, 'string', '');
  if (!raw) return null;
  const parsed = JSON.parse(raw) as SharedSetup;
  if (parsed.version !== 1 || parsed.ownerId !== ownerId || typeof parsed.revision !== 'string') {
    throw new Error('The saved setup belongs to a different account or version.');
  }
  return { ...parsed, setup: portableSetup(parsed.setup) };
}

export function withSharedSetup(blob: SettingsBlob, document: SharedSetup): SettingsBlob {
  return withBlobTypedValue(blob, SHARED_SETUP_FEATURE, SHARED_SETUP_KEY, 'string', JSON.stringify(document));
}

export function mergeSharedSetup(current: SharedSetup | null, ownerId: string, patch: PortableSetup, revision: string): SharedSetup {
  if (current && current.ownerId !== ownerId) throw new Error('Account changed before setup could be saved.');
  return { version: 1, ownerId, revision, setup: { ...current?.setup, ...portableSetup(patch) } };
}

/** Only changed categories are sent, so editing TorBox cannot revert another
 * device's newer Live TV setup. Missing categories never mean deletion. */
export function changedSetup(previous: PortableSetup, next: PortableSetup): PortableSetup {
  return Object.fromEntries(SETUP_SECTIONS.filter(key => Object.hasOwn(next, key) &&
    JSON.stringify(previous[key]) !== JSON.stringify(next[key])).map(key => [key, next[key]]));
}
