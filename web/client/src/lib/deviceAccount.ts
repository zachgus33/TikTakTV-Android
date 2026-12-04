import { platform } from "../platform/index.ts";
import type { Session } from "../types";

type Row = Record<string, unknown>;
type State = { profiles: Row[]; tables: Record<string, Row[]>; blobs: Record<string, unknown>; migrated?: boolean };
const KEY = "tiktaktv-device-account";
let queue: Promise<unknown> = Promise.resolve();
export const deviceSession: Session = {
  user: { id: "tiktaktv-device", email: "On this device" },
  backend: { url: "https://device.tiktaktv.invalid", key: "", selfHosted: true }
};

function initial(): State {
  return {
    profiles: [{ id: "device-1", user_id: "tiktaktv-device", profile_index: 1, name: "My profile", avatar_color_hex: "#89b7ed" }],
    tables: {}, blobs: {}
  };
}
async function legacySetup(): Promise<{ addons?: Array<{ url: string; manifest?: { name?: string } }> } | undefined> {
  return new Promise(resolve => {
    const request = indexedDB.open("tiktaktv", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("setup");
    request.onerror = () => resolve(undefined);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("setup", "readonly");
      const get = transaction.objectStore("setup").get("current");
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => resolve(undefined);
      transaction.oncomplete = () => db.close();
    };
  });
}

function identity(row: Row, table: string): string {
  if (table === "watch_progress") return String(row.progress_key || row.video_id || row.content_id);
  return JSON.stringify([row.content_id, row.content_type, row.season, row.episode]);
}

export function deviceRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const operation = queue.then(async () => {
    const state = (await platform.storage.get<State>(KEY)) || initial();
    if (!state.migrated) {
      const legacy = await legacySetup();
      const table = "1:addons";
      if (!state.tables[table]?.length && legacy?.addons?.length) {
        state.tables[table] = legacy.addons.map((addon, index) => ({
          url: addon.url, name: addon.manifest?.name || "", enabled: true, sort_order: index
        }));
      }
      state.migrated = true;
      await platform.storage.set(KEY, state);
    }
    const url = new URL(path, deviceSession.backend.url);
    const name = url.pathname.split("/").at(-1) || "";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
    const profile = String(body.p_profile_id ?? url.searchParams.get("profile_id")?.replace("eq.", "") ?? 1);
    const tableName = name.replace(/^sync_(?:pull|push|delete|seed)_/, "");
    const tableKey = profile + ":" + tableName;
    let result: unknown;
    let changed = false;
    if (!url.pathname.includes("/rpc/")) {
      if (!["addons", "plugins"].includes(name)) throw new Error("Unsupported device data request.");
      result = state.tables[profile + ":" + name] || [];
    } else if (name === "sync_pull_profiles") result = state.profiles;
    else if (name === "sync_push_profiles") {
      state.profiles = body.p_profiles.map((row: Row) => ({
        ...row, id: "device-" + row.profile_index, user_id: "tiktaktv-device"
      }));
      changed = true;
    } else if (name.includes("delta_cursor")) result = null;
    else if (name.includes("_delta")) throw new Error("Device storage uses complete watch snapshots.");
    else if (["profile_settings_blob", "home_catalog_settings", "collections"].includes(tableName)) {
      const blobKey = tableKey + ":" + (body.p_platform || "");
      const field = tableName === "collections" ? "collections_json" : "settings_json";
      if (name.startsWith("sync_pull_")) {
        result = Object.hasOwn(state.blobs, blobKey) ? [{ [field]: state.blobs[blobKey] }] : [];
      } else {
        state.blobs[blobKey] = body["p_" + field];
        changed = true;
      }
    } else if (name.startsWith("sync_pull_")) {
      const rows = state.tables[tableKey] || [];
      const size = Number(body.p_limit || body.p_page_size || rows.length);
      const offset = Number(body.p_offset || (body.p_page ? (body.p_page - 1) * size : 0));
      result = rows.slice(offset, offset + size);
    } else if (["sync_push_addons", "sync_push_plugins", "sync_push_provider_credentials"].includes(name)) {
      state.tables[tableKey] = body.p_addons || body.p_plugins || body.p_credentials;
      changed = true;
    } else if (name === "sync_seed_provider_credentials") {
      const key = profile + ":provider_credentials";
      const existing = state.tables[key] || [];
      state.tables[key] = existing.concat(body.p_credentials.filter((row: Row) =>
        !existing.some(saved => saved.provider === row.provider)));
      changed = true;
    } else if (name.startsWith("sync_push_") || name.startsWith("sync_delete_")) {
      const table = tableName === "library_items" ? "library" : tableName;
      if (!["library", "watched_items", "watch_progress"].includes(table)) throw new Error("Unsupported device update.");
      const key = profile + ":" + table;
      const rows = state.tables[key] || [];
      if (name.startsWith("sync_delete_")) {
        state.tables[key] = rows.filter(row => !body.p_keys.some((entry: Row | string) =>
          typeof entry === "string" ? identity(row, table) === entry :
            Object.entries(entry).every(([field, value]) => (row[field] ?? null) === value)));
      } else {
        const incoming: Row[] = body.p_items || body.p_entries;
        const keys = new Set(incoming.map(row => identity(row, table)));
        state.tables[key] = rows.filter(row => !keys.has(identity(row, table))).concat(incoming);
      }
      changed = true;
    } else throw new Error("Unsupported device operation.");
    if (changed) await platform.storage.set(KEY, state);
    return (result ?? null) as T;
  });
  queue = operation.catch(() => {});
  return operation;
}
