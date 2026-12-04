import type { Meta, ProgressRow, Video, WatchedItem } from '../types';
import type { ProviderCredentialRow } from './providerCredentials';

export const TRACKERS = [
  { id: 'trakt', name: 'Trakt', website: 'https://trakt.tv/oauth/applications', auth: 'device' },
  { id: 'simkl', name: 'Simkl', website: 'https://simkl.com/settings/developer/', auth: 'device' },
  { id: 'mdblist', name: 'MDBList', website: 'https://mdblist.com/preferences/', auth: 'device' },
  { id: 'anilist', name: 'AniList', website: 'https://anilist.co/settings/developer', auth: 'pin' },
  { id: 'wetrakr', name: 'WeTrakr', website: 'https://wetrakr.com', auth: 'device' },
  { id: 'publicmetadb', name: 'PublicMetaDB', website: 'https://publicmetadb.com/settings', auth: 'key' },
] as const;
export type TrackerId = typeof TRACKERS[number]['id'];
export type TrackingConnection = Record<string, unknown> & { access_token?: string; api_key?: string;
  refresh_token?: string; client_id?: string; username?: string; enabled?: boolean; expires_at?: number };
export type TrackingImport = { library: Meta[]; metadata: Meta[]; progress: ProgressRow[]; watched: WatchedItem[] };
type Json = Record<string, any>;

// Only a renewal hint. The provider still verifies the token before it is saved.
export function trackingTokenExpiry(token: string): number | undefined {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return Number.isSafeInteger(payload.exp) && payload.exp > 0 && Number.isFinite(payload.exp * 1000) ? payload.exp * 1000 : undefined;
  } catch { return undefined; }
}

export function connectionFor(rows: ProviderCredentialRow[], id: TrackerId): TrackingConnection {
  const connection = rows.find(row => row.provider === 'tracking:' + id)?.credentialJson || {};
  return id === 'trakt' && connection.access_token ? { ...connection, enabled: true } : connection;
}
export class TrackingError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
export async function integrationRequest(input: Json): Promise<Json> {
  const response = await fetch('/api/integrations', { method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(25000) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new TrackingError(data.error || 'Tracking service could not be reached.', response.status);
  return data;
}
export async function trackingRequest(id: TrackerId, connection: TrackingConnection, path: string, method = 'GET', body?: Json) {
  return (await integrationRequest({ action: 'request', provider: id, connection, path, method, body })).data;
}
export async function verifyTracking(id: TrackerId, connection: TrackingConnection): Promise<string> {
  if (id === 'anilist') {
    const result = await trackingRequest(id, connection, '/', 'POST', { query: 'query { Viewer { id name } }' });
    if (!result.data?.Viewer?.id) throw new Error('AniList did not return an account.');
    return result.data.Viewer.name;
  }
  const paths = { trakt: '/users/settings', simkl: '/users/settings', mdblist: '/user', wetrakr: '/account/settings',
    publicmetadb: '/api/external/lists?page=1&perPage=1' };
  const result = await trackingRequest(id, connection, paths[id], id === 'simkl' ? 'POST' : 'GET', id === 'simkl' ? {} : undefined);
  if (!result || typeof result !== 'object') throw new Error('The service did not accept these credentials.');
  return result.user?.username || result.info?.username || result.username || (id === 'publicmetadb' ? 'API key connected' : 'Connected');
}
export function trackingItems(value: any): Json[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['items', 'data', 'results']) if (Array.isArray(value[key])) return value[key];
  return ['movies', 'shows', 'anime'].flatMap(key => Array.isArray(value[key]) ?
    value[key].map((row: Json) => ({ ...row, type: row.type || (key === 'movies' ? 'movie' : 'series') })) : []);
}
const positive = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : undefined;
const timestamp = (value: unknown) => typeof value === 'number' ? (value < 100000000000 ? value * 1000 : value) :
  typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0;
export function trackingMeta(row: Json): Meta | null {
  const raw = row.movie || row.show || row.anime || row.media || row;
  const ids = raw.ids || row.ids || {};
  const imdb = String(ids.imdb || ids.imdbid || raw.imdb_id || raw.imdbid || '').match(/tt\d+/)?.[0];
  const tmdb = positive(ids.tmdb || ids.tmdbid || raw.tmdb_id || raw.tmdbid || row.tmdb_id);
  const anilist = positive(ids.anilist || raw.anilist_id);
  const id = imdb || (tmdb ? 'tmdb:' + tmdb : anilist ? 'anilist:' + anilist : null);
  if (!id) return null;
  const type = row.movie || ['movie', 'movies'].includes(row.type || raw.type || row.media_type || raw.media_type) ? 'movie' : 'series';
  const title = typeof raw.title === 'string' ? raw.title : raw.title?.english || raw.title?.romaji || raw.name || row.title || 'Untitled';
  const poster = raw.poster || raw.poster_url || raw.poster_path || raw.images?.poster?.full;
  return { id, type, name: title, poster: poster?.startsWith('/') ? 'https://image.tmdb.org/t/p/w500' + poster : poster,
    background: raw.backdrop_path ? 'https://image.tmdb.org/t/p/w1280' + raw.backdrop_path : undefined,
    description: raw.overview || raw.description, releaseInfo: String(raw.year || ''),
    runtime: raw.runtime ? raw.runtime + ' min' : undefined, genres: raw.genres || [], cast: [], director: [], writer: [],
    videos: [], trailers: [], externalRatings: [], manifestUrl: '', addonName: 'Tracking' };
}
export function decodeTrackingRows(library: Json[], playback: Json[], history: Json[]): TrackingImport {
  const metadata = new Map<string, Meta>();
  const saved = new Map<string, Meta>();
  const progress: ProgressRow[] = [];
  const watched: WatchedItem[] = [];
  const remember = (row: Json) => { const meta = trackingMeta(row); if (meta) metadata.set(meta.id, meta); return meta; };
  for (const row of library) { const meta = remember(row); if (meta) saved.set(meta.id, meta); }
  for (const row of playback) {
    const meta = remember(row); if (!meta) continue;
    const episode = row.episode && typeof row.episode === 'object' ? row.episode : {};
    const rawSeason = episode.season ?? row.season ?? row.season_number;
    const season = rawSeason != null && Number.isInteger(Number(rawSeason)) && Number(rawSeason) >= 0 ? Number(rawSeason) : undefined;
    const number = positive(episode.number || row.episode_number || (typeof row.episode === 'number' ? row.episode : undefined));
    if (meta.type === 'series' && (season == null || !number)) continue;
    const durationMs = positive(row.runtime_ms || row.duration_ms) || (positive(row.runtime || episode.runtime || row.movie?.runtime) || 0) * 60000;
    const positionMs = positive(row.position_ms) || durationMs * Math.min(100, Math.max(0, Number(row.progress || row.progress_percent || 0))) / 100;
    // A percentage without a runtime cannot safely become a seek position.
    if (!durationMs || !positionMs) continue;
    const videoId = meta.type === 'movie' ? meta.id : `${meta.id}:${season}:${number}`;
    if (season != null && number) meta.videos.push({ id: videoId, title: episode.title || 'Episode ' + number, season, episode: number });
    progress.push({ contentId: meta.id, contentType: meta.type, videoId, season, episode: number, positionMs, durationMs,
      lastWatched: timestamp(row.paused_at || row.updated_at || row.last_watched_at), progressKey: videoId });
  }
  for (const row of history) {
    const meta = remember(row); if (!meta) continue;
    const add = (season?: number, episode?: number, at?: unknown) => watched.push({ contentId: meta.id, contentType: meta.type,
      title: meta.name, season, episode, watchedAt: timestamp(at || row.last_watched_at || row.watched_at) });
    if (meta.type === 'movie') add();
    else if (row.episode?.number) add(row.episode.season, row.episode.number, row.watched_at);
    else if (positive(row.episode) && positive(row.season)) add(Number(row.season), Number(row.episode), row.watched_at);
    else for (const season of row.seasons || []) for (const episode of season.episodes || [])
      if (episode.number) add(season.number, episode.number, episode.last_watched_at || episode.watched_at);
  }
  return { library: [...saved.values()], metadata: [...metadata.values()], progress, watched };
}
async function pages(id: TrackerId, connection: TrackingConnection, path: string): Promise<Json[]> {
  const rows: Json[] = [];
  for (let page = 1; page <= 100; page++) {
    const query = id === 'publicmetadb' ? `page=${page}&perPage=200` : id === 'mdblist' ? `limit=200&offset=${(page-1)*200}` : `limit=200&page=${page}`;
    const response = await integrationRequest({ action: 'request', provider: id, connection,
      path: path + (path.includes('?') ? '&' : '?') + query });
    const items = trackingItems(response.data); rows.push(...items);
    const totalPages = Number(response.pageCount || response.data?.pagination?.totalPages || response.data?.pagination?.total_pages || 0);
    if (items.length < 200 || totalPages && page >= totalPages) return rows;
  }
  throw new Error('This account needs more than 100 pages. Import stopped before saving an incomplete snapshot.');
}
export async function fetchTrackingSnapshot(id: TrackerId, connection: TrackingConnection): Promise<TrackingImport> {
  if (id === 'anilist') {
    const user = await trackingRequest(id, connection, '/', 'POST', { query: 'query { Viewer { id name } }' });
    const body = await trackingRequest(id, connection, '/', 'POST', { query: `query ($userId:Int) { MediaListCollection(userId:$userId,type:ANIME) { lists { entries { status progress updatedAt media { id title { english romaji } coverImage { large } episodes duration } } } } }`, variables: { userId: user.data.Viewer.id } });
    const entries: Json[] = (body.data?.MediaListCollection?.lists || []).flatMap((list: Json) => list.entries || []);
    const library = entries.filter(row => row.status !== 'DROPPED').map(row => ({ type: 'series', media: {
      ...row.media, anilist_id: row.media.id, poster: row.media.coverImage?.large } }));
    const history = entries.flatMap(row => Array.from({ length: Math.min(10000, Number(row.progress) || 0) }, (_, index) => ({ type: 'series',
      media: { ...row.media, anilist_id: row.media.id }, season: 1, episode: index + 1, watched_at: row.updatedAt })));
    return decodeTrackingRows(library, [], history);
  }
  if (id === 'publicmetadb') {
    const lists = await pages(id, connection, '/api/external/lists');
    const library: Json[] = [];
    for (const list of lists.filter(row => row.type === 'watchlist')) library.push(...await pages(id, connection, '/api/external/lists/' + encodeURIComponent(list.id) + '/items'));
    const playback = await pages(id, connection, '/api/external/resume');
    const history = await pages(id, connection, '/api/external/watched');
    return decodeTrackingRows(library, playback, history);
  }
  if (id === 'simkl') {
    const body = await trackingRequest(id, connection, '/sync/all-items');
    const all = trackingItems(body);
    const playback = trackingItems(await trackingRequest(id, connection, '/sync/playback'));
    return decodeTrackingRows(all.filter(row => row.status !== 'dropped'), playback,
      all.filter(row => row.status === 'completed' || row.seasons?.length));
  }
  if (id === 'wetrakr') {
    const library = [...await pages(id, connection, '/sync/tracking/planning/movies'), ...await pages(id, connection, '/sync/tracking/planning/shows')];
    const playback = [...await pages(id, connection, '/sync/tracking/playing/movies'), ...await pages(id, connection, '/sync/tracking/playing/episodes')];
    const history = [...await pages(id, connection, '/sync/tracking/watched/movies'), ...await pages(id, connection, '/sync/tracking/watched/episodes')];
    return decodeTrackingRows(library, playback, history);
  }
  const library = await pages(id, connection, id === 'trakt' ? '/sync/watchlist?extended=full' : '/watchlist/items');
  const playback = await pages(id, connection, '/sync/playback');
  const history = id === 'trakt' ? [...await pages(id, connection, '/sync/watched/movies?extended=full'), ...await pages(id, connection, '/sync/watched/shows?extended=full')] :
    await pages(id, connection, '/sync/watched');
  return decodeTrackingRows(library, playback, history);
}

export function trackingTarget(meta: Meta, video?: Video): Json | null {
  const imdb = meta.id.match(/tt\d+/)?.[0];
  const tmdb = /^tmdb:(\d+)$/.exec(meta.id)?.[1];
  const anilist = /^anilist:(\d+)$/.exec(meta.id)?.[1];
  if (!imdb && !tmdb && !anilist) return null;
  return { title: meta.name, type: meta.type, ids: { ...(imdb ? { imdb } : {}), ...(tmdb ? { tmdb: Number(tmdb) } : {}),
    ...(anilist ? { anilist: Number(anilist) } : {}) }, season: video?.season, episode: video?.episode };
}
export async function sendTrackingProgress(id: TrackerId, connection: TrackingConnection, meta: Meta, video: Video | undefined,
  positionMs: number, durationMs: number, ended: boolean, resolvedIds: Json = {}, phase: 'playing' | 'pause' = 'pause'): Promise<void> {
  const target = trackingTarget(meta, video);
  if (target) target.ids = { ...target.ids, ...Object.fromEntries(Object.entries(resolvedIds).filter(([,value]) => value)) };
  if (!target || !durationMs || id !== 'trakt' && connection.enabled === false) return;
  const completed = ended || positionMs / durationMs >= .9;
  if (id === 'anilist') {
    if (!target.ids.anilist || !video?.episode || !completed) return;
    await trackingRequest(id, connection, '/', 'POST', { query: `mutation ($id:Int,$progress:Int) { SaveMediaListEntry(mediaId:$id,progress:$progress,status:CURRENT) { id progress } }`,
      variables: { id: target.ids.anilist, progress: video.episode } });
    return;
  }
  if (meta.type !== 'movie' && (video?.season == null || !video?.episode)) return;
  if (id === 'publicmetadb') {
    if (!target.ids.tmdb) return;
    const media_type = meta.type === 'movie' ? 'movie' : 'tv';
    await trackingRequest(id, connection, completed ? '/api/external/watched?dedupe=true' : '/api/external/resume', 'POST',
      { tmdb_id: target.ids.tmdb, media_type, season: video?.season || 0, episode: video?.episode || 0,
        ...(completed ? { watched_at: new Date().toISOString() } : { position_ms: positionMs, runtime_ms: durationMs }) });
    return;
  }
  const title = { title: meta.name, ids: target.ids };
  const body = meta.type === 'movie' ? { movie: title } : { show: title, episode: { season: video!.season, number: video!.episode } };
  await trackingRequest(id, connection, '/scrobble/' + (completed ? 'stop' : phase === 'playing' ? 'start' : 'pause'), 'POST',
    { ...body, progress: Math.min(100, Math.max(0, positionMs / durationMs * 100)) });
}

export type TrackingReport = { at: number; completed: boolean; phase: string; position: number };
/** Heartbeats can be throttled; transitions must reach the tracker immediately. */
export function shouldReportTracking(prior: TrackingReport | undefined, next: TrackingReport): boolean {
  if (!prior) return true;
  if (prior.completed) return false;
  if (next.completed || next.phase !== prior.phase) return true;
  if (next.phase === 'playing' && next.at - prior.at < 60_000) return false;
  return Math.abs(next.position - prior.position) >= 1000 || next.at - prior.at >= 2000;
}
