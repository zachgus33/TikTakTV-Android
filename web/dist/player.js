'use strict';

const video = document.getElementById('video');
const status = document.getElementById('status');
const title = document.getElementById('now');
const search = document.getElementById('search');
const groupFilter = document.getElementById('channelGroup');
const favorite = document.getElementById('favoriteChannel');
let favorites = new Set();
let groups = [];
let filterMode = 'all';
let channelPage = 0;
let channelMatches = [];
const pageSize = 80;
const groupList = document.getElementById('groupList');
const previousChannels = document.getElementById('previousChannels');
const nextChannels = document.getElementById('nextChannels');
const list = document.getElementById('channelList');
const count = document.getElementById('channelCount');
const schedule = document.getElementById('schedule');
const currentProgram = document.getElementById('currentProgram');
const restartProgram = document.getElementById('restartProgram');
const nextProgram = document.getElementById('nextProgram');
const guideStatus = document.getElementById('guideStatus');
const grid = document.getElementById('programmeGrid');
const earlier = document.getElementById('earlier');
const later = document.getElementById('later');
const halfHour = 30 * 60 * 1000;
let guideOffset = 0;
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
let programs = new Map();
let channels = [];
let selected = null;
let hls;
let operation = 0;
let request;

function setupChanged() {
  window.dispatchEvent(new Event('setupchanged'));
  if (parent !== window && !window.applyingAccountSetup && window.accountSetupReady) {
    clearTimeout(window.accountSetupTimer);
    window.accountSetupTimer = setTimeout(() => postToParent({type:'tiktaktv:setup-changed',setup:exportSetup(true)}),300);
  }
}

function mediaUrl(value, base) {
  const url = new URL(value, base);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS media URL.');
  }
  // Provider URLs may use HTTP: requests and playback go through our HTTPS
  // server instead of making mixed-content requests from the browser.
  return url;
}

function parsePlaylist(content, base) {
  const entries = [];
  let pending;
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXTINF:')) {
      const divider = line.search(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
      const attributes = Object.fromEntries(Array.from(line.slice(0, divider < 0 ? undefined : divider).matchAll(/([\w-]+)="([^"]*)"/g), match => [match[1].toLowerCase(), match[2]]));
      pending = {
        name: (divider < 0 ? '' : line.slice(divider + 1).trim()) || 'Unnamed channel',
        id: attributes['tvg-id'] || '',
        group: attributes['group-title'] || '',
        catchup: Catchup.fromAttributes(attributes)
      };
      if (!pending.id) pending.id = pending.name;
    } else if (line && !line.startsWith('#')) {
      try {
        const url = mediaUrl(line, base);
        entries.push({ name: url.hostname, group: '', id: '', ...pending, url });
      } catch {
        // Unsupported playlist entries can coexist with playable channels.
      }
      pending = null;
    }
  }
  return entries;
}

function renderChannels() {
  const term = search.value.trim().toLowerCase();
  channelMatches = channels.filter(channel =>
    (filterMode === 'all' || (filterMode === 'favorites' ? favorites.has(channel.url.href) : channel.group === groups[Number(filterMode)])) &&
    (channel.name + ' ' + channel.group).toLowerCase().includes(term));
  channelPage = Math.min(channelPage, Math.max(0, Math.ceil(channelMatches.length / pageSize) - 1));
  count.textContent = channelMatches.length.toLocaleString() + ' channels';
  previousChannels.disabled = channelPage === 0;
  nextChannels.disabled = (channelPage + 1) * pageSize >= channelMatches.length;
  document.getElementById('channelPage').textContent = channelMatches.length ?
    (channelPage * pageSize + 1) + '–' + Math.min((channelPage + 1) * pageSize, channelMatches.length) +
    ' of ' + channelMatches.length.toLocaleString() : 'No channels';
  drawGuide(channelMatches.slice(channelPage * pageSize, (channelPage + 1) * pageSize));
  for (const button of groupList.querySelectorAll('button')) {
    button.setAttribute('aria-current', String(button.dataset.group === filterMode));
  }
}

function chooseGroup(value) {
  filterMode = value;
  channelPage = 0;
  groupFilter.value = value;
  renderChannels();
  try { localStorage.setItem('tiktaktv-channel-group', value === 'all' || value === 'favorites' ? value : groups[Number(value)]); } catch {}
}

function updateGroups() {
  // Retain the provider's category order and the channel order within each category.
  groups = Array.from(new Set(channels.map(channel => channel.group || 'Uncategorized')));
  const totals = new Map();
  for (const channel of channels) {
    const group = channel.group || 'Uncategorized';
    channel.group = group;
    totals.set(group, (totals.get(group) || 0) + 1);
  }
  let preferred;
  try { preferred = localStorage.getItem('tiktaktv-channel-group'); } catch {}
  filterMode = preferred === 'favorites' || preferred === 'all' ? preferred :
    groups.includes(preferred) ? String(groups.indexOf(preferred)) : groups.length ? '0' : 'all';
  groupFilter.replaceChildren(new Option('All channels', 'all'), new Option('Favorites', 'favorites'));
  groupList.replaceChildren();
  const options = [['all', 'All channels', channels.length], ['favorites', 'Favorites', favorites.size],
    ...groups.map((group, index) => [String(index), group, totals.get(group)])];
  for (const [value, label, total] of options) {
    if (value !== 'all' && value !== 'favorites') groupFilter.append(new Option(label, value));
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.group = value;
    const name = document.createElement('span');
    name.textContent = label;
    const size = document.createElement('small');
    size.textContent = total.toLocaleString();
    button.append(name, size);
    button.addEventListener('click', () => chooseGroup(value));
    row.append(button);
    groupList.append(row);
  }
  groupFilter.disabled = !channels.length;
  groupFilter.value = filterMode;
  channelPage = 0;
}

groupFilter.addEventListener('change', () => chooseGroup(groupFilter.value));
previousChannels.addEventListener('click', () => { channelPage--; renderChannels(); grid.scrollTop = 0; });
nextChannels.addEventListener('click', () => { channelPage++; renderChannels(); grid.scrollTop = 0; });

function updateFavorite() {
  favorite.hidden = !selected;
  const saved = !!selected && favorites.has(selected.url.href);
  favorite.textContent = saved ? 'Remove from favorites' : 'Add to favorites';
  favorite.setAttribute('aria-pressed', String(saved));
}

favorite.addEventListener('click', () => {
  if (!selected) return;
  const href = selected.url.href;
  if (favorites.has(href)) favorites.delete(href);
  else favorites.add(href);
  updateFavorite();
  renderChannels();
  setupChanged();
});

updateGroups();

function tune(channel) {
  begin();
  const previous = list.querySelector('[aria-current="true"]');
  if (previous) previous.setAttribute('aria-current', 'false');
  selected = channel;
  showSchedule();
  play(channel.url, channel.name, true);
}

function drawGuide(matches) {
  earlier.disabled = later.disabled = !channels.length;
  const start = Math.floor(Date.now() / halfHour) * halfHour + guideOffset * halfHour;
  const end = start + 6 * halfHour;
  const slot = halfHour / 6;
  const header = document.getElementById('timeAxis');
  header.className = 'timelineRow timelineHeader';
  header.replaceChildren();
  for (let index = 0; index < 6; index++) {
    const time = document.createElement('span');
    time.style.gridColumn = (index * 6 + 2) + ' / span 6';
    time.textContent = clock.format(start + index * halfHour);
    header.append(time);
  }
  list.replaceChildren();
  for (const channel of matches) {
    const row = document.createElement('li');
    row.className = 'timelineRow';
    const button = document.createElement('button');
    button.className = 'timelineChannel';
    button.textContent = channel.name;
    button.setAttribute('aria-current', String(channel === selected));
    button.addEventListener('click', () => {
      tune(channel);
      button.setAttribute('aria-current', 'true');
    });
    row.append(button);
    const entries = programs.get(channel.id) || [];
    let found = false;
    for (const entry of entries) {
      if (entry.end <= start) continue;
      if (entry.start >= end) break;
      if (entry.end <= entry.start) continue;
      found = true;
      const replay = Catchup.url(channel, entry, Date.now());
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'timelineProgram';
      if (replay) {
        cell.setAttribute('aria-label', 'Replay ' + entry.name);
        cell.addEventListener('click', () => playReplay(channel, entry, replay));
      } else {
        cell.addEventListener('click', () => tune(channel));
      }
      const from = Math.max(0, Math.floor((entry.start - start) / slot)) + 2;
      const to = Math.min(36, Math.ceil((entry.end - start) / slot)) + 2;
      cell.style.gridColumn = from + ' / ' + Math.max(from + 1, to);
      cell.style.gridRow = '1';
      cell.title = clock.format(entry.start) + ' · ' + entry.name;
      const label = document.createElement('span');
      label.textContent = entry.name;
      const time = document.createElement('small');
      time.textContent = clock.format(entry.start) + ' – ' + clock.format(entry.end);
      cell.append(label, time);
      if (entry.start <= Date.now() && entry.end > Date.now()) cell.classList.add('onNow');
      row.append(cell);
    }
    if (!found) {
      const empty = document.createElement('button');
      empty.className = 'timelineEmpty';
      empty.textContent = guideLoading ? 'Listings loading…' : 'No listings · Watch channel';
      empty.addEventListener('click', () => tune(channel));
      row.append(empty);
    }
    list.append(row);
  }
}

earlier.addEventListener('click', () => {
  guideOffset -= 6;
  renderChannels();
});
later.addEventListener('click', () => {
  guideOffset += 6;
  renderChannels();
});

function begin() {
  if (request) request.abort();
  request = null;
  return ++operation;
}

function loadChannels(content, base) {
  const entries = parsePlaylist(content, base);
  if (!entries.length) throw new Error('No usable channel URLs were found in this playlist.');
  useChannels(entries);
  if (base) portableLiveTvExtras.playlistUrl = mediaUrl(base).href;
  const header = content.split(/\r?\n/, 1)[0];
  const guide = /(?:x-tvg-url|url-tvg)="([^"]+)"/i.exec(header);
  if (guide) {
    try { loadGuide({ url: mediaUrl(guide[1].split(',')[0], base).href }).catch(() => {}); } catch {}
  }
}

function useChannels(entries, restoring = false) {
  if (!restoring) portableLiveTvExtras = {};
  cancelGuide();
  channels = entries;
  window.dispatchEvent(new Event('channelschanged'));
  selected = null;
  showSchedule();
  search.value = '';
  search.disabled = false;
  updateGroups();
  renderChannels();
  title.textContent = 'Live TV';
  status.textContent = 'Choose a channel to watch.';
  document.getElementById('guideActions').hidden = true;
  setupChanged();
}

async function play(url, name, fromPlaylist) {
  window.dispatchEvent(new Event('tiktaktv:watch'));
  document.getElementById('previewPane').removeAttribute('data-empty');
  document.getElementById('guideActions').hidden = true;
  video.controls = true;
  const current = operation;
  if (hls) hls.destroy();
  hls = null;
  video.pause();
  video.removeAttribute('src');
  video.load();
  title.textContent = name;
  status.textContent = 'Loading stream…';
  let source;
  try { source = await prepareProviderPlayback(url); }
  catch (error) { if (current === operation) status.textContent = error.message; return; }
  if (current !== operation) return;
  const start = () => {
    video.play().catch(() => {
      if (current === operation && !video.error) status.textContent = 'Press Play to begin.';
    });
  };
  const directFile = /\.(mp4|webm|ogg|ogv|mov|m4v)$/i.test(url.pathname);
  const useHls = /\.m3u8$/i.test(url.pathname) || (!directFile && fromPlaylist);
  const nativeHls = video.canPlayType('application/vnd.apple.mpegurl');
  if (useHls && !nativeHls && window.Hls && Hls.isSupported()) {
    hls = new Hls();
    hls.on(Hls.Events.MANIFEST_PARSED, start);
    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal && current === operation) status.textContent = 'Could not play this HLS stream. Check the URL, format, and provider’s browser access settings.';
    });
    hls.loadSource(source);
    hls.attachMedia(video);
  } else {
    video.src = source;
    start();
  }
}

video.addEventListener('playing', () => { status.textContent = 'Playing'; });
video.addEventListener('error', () => {
  status.textContent = 'Could not play this stream. Check the URL and whether your browser supports its format.';
});
let searchTimer;
search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { channelPage = 0; renderChannels(); }, 100);
});

document.getElementById('sourceForm').addEventListener('submit', async event => {
  event.preventDefault();
  const current = begin();
  try {
    const url = mediaUrl(document.getElementById('sourceUrl').value.trim());
    selected = null;
    const previous = list.querySelector('[aria-current="true"]');
    if (previous) previous.setAttribute('aria-current', 'false');
    showSchedule();
    if (/\.m3u8?$/i.test(url.pathname) || url.searchParams.get('type')?.startsWith('m3u')) {
      request = new AbortController();
      status.textContent = 'Opening source…';
      let response, sourceUrl;
      try {
        ({ response, sourceUrl } = await readProviderSource(url, { signal: request.signal }));
      } catch (error) {
        if (current !== operation) return;
        if (/\.m3u8$/i.test(url.pathname)) {
          play(url, 'Live stream', false);
          return;
        }
        throw new Error('Could not fetch this playlist. Download it from your provider and import the file.');
      }
      if (!response.ok) throw new Error('The provider returned HTTP ' + response.status + '.');
      const content = await response.text();
      if (current !== operation) return;
      if (/^#EXT-X-/m.test(content)) play(url, 'Live stream', true);
      else loadChannels(content, sourceUrl || url.href);
    } else {
      play(url, 'Live stream', false);
    }
  } catch (error) {
    if (current === operation) status.textContent = error.message;
  }
});

document.getElementById('playlist').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const current = begin();
  try {
    const content = await file.text();
    if (current !== operation) return;
    if (/^#EXT-X-/m.test(content)) throw new Error('Open the original HLS stream URL to play this manifest.');
    loadChannels(content);
  } catch (error) {
    if (current === operation) status.textContent = error.message;
  }
});

function playReplay(channel, entry, url) {
  begin();
  selected = channel;
  showSchedule();
  play(url, entry.name, false);
}

function showSchedule() {
  updateFavorite();
  const entries = selected && programs.get(selected.id);
  schedule.hidden = !entries;
  restartProgram.hidden = true;
  if (!entries) return;
  const now = Date.now();
  const current = entries.find(entry => entry.start <= now && entry.end > now);
  const next = entries.find(entry => entry.start > now);
  currentProgram.textContent = current ? current.name : 'No current listing';
  const replay = current && Catchup.url(selected, current, now);
  if (replay) {
    restartProgram.hidden = false;
    restartProgram.onclick = () => {
      const latest = Catchup.url(selected, current, Date.now());
      if (latest) playReplay(selected, current, latest);
    };
  }
  nextProgram.textContent = next ? clock.format(next.start) + ' · ' + next.name : 'No upcoming listing';
}

document.getElementById('guide').addEventListener('change', event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (file) loadGuide({ file }).catch(() => {});
});

const codeField = document.getElementById('friendCode');
const codeStatus = document.getElementById('codeStatus');
const applyCode = document.getElementById('applyCode');
const saveCode = document.getElementById('saveCode');
const torboxKey = document.getElementById('torboxKey');
const torboxStatus = document.getElementById('torboxStatus');
const torboxFiles = document.getElementById('torboxFiles');
const sectionNames = { collections: 'Collections', addons: 'Add-ons', torbox: 'TorBox with its API key', liveTv: 'Live TV' };
let pendingSetup = null;
let portableLiveTvExtras = {};
let portableTorboxExtras = {};

function showCodeStatus(message) {
  codeStatus.hidden = false;
  codeStatus.textContent = message;
}

function importableSetup(data) {
  const setup = {};
  if (data.liveTv) {
    if (!Array.isArray(data.liveTv.channels) || (data.liveTv.programs != null && !Array.isArray(data.liveTv.programs))) {
      throw new Error('The Live TV setup is invalid.');
    }
    setup.liveTv = {
      ...data.liveTv,
      channels: data.liveTv.channels.map(channel => {
        if (typeof channel.name !== 'string' || typeof channel.group !== 'string' ||
            typeof channel.id !== 'string' || typeof channel.url !== 'string') {
          throw new Error('The Friend Code contains an invalid channel.');
        }
        return { ...channel, url: mediaUrl(channel.url), catchup: Catchup.validate(channel.catchup) };
      }),
      guideUrl: data.liveTv.guideUrl ? mediaUrl(data.liveTv.guideUrl).href : '',
      guideUpdatedAt: Number(data.liveTv.guideUpdatedAt) || 0,
      guideSchema: Number(data.liveTv.guideSchema) || 0,
      favorites: new Set((data.liveTv.favorites || []).map(value => mediaUrl(value).href)),
      calendar: CalendarSetup.validate(data.liveTv.calendar),
      sports: SportsHub.validate(data.liveTv.sports),
      xtream: data.liveTv.xtream ? XtreamSetup.validate(data.liveTv.xtream) : null,
      programs: new Map((data.liveTv.programs || []).map(([id, entries]) => {
        if (typeof id !== 'string' || !Array.isArray(entries) || entries.some(entry =>
          !Number.isFinite(entry.start) || !Number.isFinite(entry.end) || typeof entry.name !== 'string')) {
          throw new Error('The Friend Code contains an invalid guide.');
        }
        return [id, entries];
      }))
    };
  }
  if (data.torbox) {
    if (typeof data.torbox.apiKey !== 'string' || !data.torbox.apiKey.trim() ||
        /\s/.test(data.torbox.apiKey) || data.torbox.apiKey.length > 512) {
      throw new Error('The TorBox key in this code is invalid.');
    }
    setup.torbox = data.torbox;
  }
  for (const section of ['collections', 'addons']) {
    if (Object.hasOwn(data, section)) setup[section] = CatalogSetup.validate(section, data[section]);
  }
  if (Object.keys(setup).length !== Object.keys(data).length) {
    throw new Error('This browser build cannot apply every category in the code.');
  }
  return setup;
}

function clearReview() {
  pendingSetup = null;
  applyCode.hidden = true;
}

codeField.addEventListener('input', () => {
  clearReview();
  saveCode.disabled = true;
});
saveCode.addEventListener('click', () => {
  const download = document.createElement('a');
  const url = URL.createObjectURL(new Blob([codeField.value], { type: 'text/plain' }));
  download.href = url;
  download.download = 'TikTakTV-setup.tttv';
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
});
document.getElementById('codeFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  clearReview();
  saveCode.disabled = true;
  if (file.size > 12 * 1024 * 1024) {
    showCodeStatus('This Friend Code file is too large.');
    return;
  }
  try {
    codeField.value = await file.text();
    document.getElementById('previewCode').click();
  } catch {
    showCodeStatus('Could not read this Friend Code file.');
  }
});
function exportSetup(portable = false) {
  const setup = CatalogSetup.export();
  const xtream = XtreamSetup.export();
  const calendar = CalendarSetup.export();
  if (channels.length || programs.size || xtream || calendar.length || SportsHub.preferences.teams.length || SportsHub.preferences.leagues.length || SportsHub.preferences.sports.length) setup.liveTv = {
    ...portableLiveTvExtras,
    channels: portable && (xtream || portableLiveTvExtras.playlistUrl) ? [] : channels.map(channel => ({ ...channel, url: channel.url.href })),
    programs: portable ? [] : Array.from(programs), guideUrl, guideUpdatedAt, guideSchema, xtream, favorites: Array.from(favorites), calendar, sports: SportsHub.export()
  };
  if (portable && setup.liveTv) {
    delete setup.liveTv.guideUpdatedAt; delete setup.liveTv.guideSchema;
    if (xtream || portableLiveTvExtras.playlistUrl) setup.liveTv.hydrateFromSources = true;
  }
  if (torboxKey.value.trim()) {
    const apiKey=torboxKey.value.trim();
    setup.torbox={...portableTorboxExtras,apiKey};
    const preferences=setup.torbox.nativePreferences;
    if(preferences && typeof preferences==='object' && Object.hasOwn(preferences,'torbox_api_key')) {
      setup.torbox.nativePreferences={...preferences,torbox_api_key:{...preferences.torbox_api_key,type:'string',value:apiKey}};
    }
  }
  return setup;
}

document.getElementById('createCode').addEventListener('click', () => {
  clearReview();
  saveCode.disabled = true;
  try {
    const selected = Array.from(document.querySelectorAll('#shareSections input:checked'), input => input.value);
    const setup = exportSetup();
    if (selected.some(section => !Object.hasOwn(setup, section))) {
      throw new Error('Add setup data for every selected category before creating a code.');
    }
    codeField.value = FriendCode.encode(setup, selected);
    saveCode.disabled = false;
    codeField.select();
    showCodeStatus('Copy the selected code and send it privately.');
  } catch (error) {
    showCodeStatus(error.message);
  }
});

document.getElementById('previewCode').addEventListener('click', () => {
  clearReview();
  try {
    pendingSetup = importableSetup(FriendCode.decode(codeField.value));
    applyCode.hidden = false;
    showCodeStatus('Applying this code replaces your current ' + Object.keys(pendingSetup)
      .map(section => sectionNames[section]).join(' and ') + ' setup.');
  } catch (error) {
    showCodeStatus(error.message);
  }
});

let setupHydration = 0;
function sameProvider(left, right) {
  if (!left || !right) return false;
  return String(left.server).replace(/\/+$/, '') === String(right.server).replace(/\/+$/, '') &&
    left.user === right.user && left.password === right.password;
}
function applySetup(setup) {
  const hydration = ++setupHydration;
  if (setup.liveTv) {
    const incoming = setup.liveTv;
    const sameSource = sameProvider(incoming.xtream, XtreamSetup.export()) ||
      !!incoming.playlistUrl && incoming.playlistUrl === portableLiveTvExtras.playlistUrl;
    if (!incoming.channels.length && sameSource) incoming.channels = channels;
    const sameGuide = sameSource && (!incoming.guideUrl || incoming.guideUrl === guideUrl);
    if (!incoming.programs.size && sameGuide && programs.size) {
      incoming.programs = programs; incoming.guideSchema = guideSchema; incoming.guideUpdatedAt = guideUpdatedAt;
    } else if (!incoming.programs.size) {
      incoming.guideSchema = 0; incoming.guideUpdatedAt = 0;
    }
    cancelGuide();
    portableLiveTvExtras = { ...setup.liveTv };
    delete portableLiveTvExtras.channels; delete portableLiveTvExtras.programs;
    channels = setup.liveTv.channels;
    guideUrl = setup.liveTv.guideUrl;
    guideUpdatedAt = setup.liveTv.guideUpdatedAt;
    guideSchema = setup.liveTv.guideSchema;
    programs = setup.liveTv.programs;
    favorites = setup.liveTv.favorites;
    XtreamSetup.apply(setup.liveTv.xtream);
    if (!guideUrl) guideUrl = XtreamSetup.guideUrl();
    CalendarSetup.apply(setup.liveTv.calendar);
    SportsHub.apply(setup.liveTv.sports);
    window.dispatchEvent(new Event('channelschanged'));
    selected = null;
    showSchedule();
    search.value = '';
    search.disabled = !channels.length;
    updateGroups();
    renderChannels();
    if (channels.length) {
      title.textContent = 'Live TV';
      status.textContent = 'Choose a channel to watch.';
      document.getElementById('guideActions').hidden = true;
    }
  }
  if (setup.torbox) {
    portableTorboxExtras = { ...setup.torbox };
    torboxKey.value = setup.torbox.apiKey;
    clearTorboxLibrary();
  }
  CatalogSetup.apply(setup);
  setupChanged();
  document.getElementById('guideProgress').textContent = programs.size ?
    'Saved guide · ready to watch' : channels.length ? 'Channels ready · add or update your guide' : 'Add a playlist to get started.';
  if (setup.liveTv && !channels.length && (setup.liveTv.xtream?.live || setup.liveTv.playlistUrl)) {
    status.textContent = 'Loading your saved channels…';
    Promise.resolve().then(async () => {
      try {
        let entries;
        if (setup.liveTv.xtream?.live) entries = await XtreamSetup.savedChannels();
        else {
          const { response, sourceUrl } = await readProviderSource(mediaUrl(setup.liveTv.playlistUrl));
          entries = parsePlaylist(await response.text(),sourceUrl);
        }
        if (hydration !== setupHydration) return;
        if (!entries.length) throw new Error('No saved channels available.');
        useChannels(entries,true);
        refreshGuideInBackground();
      } catch { if (hydration === setupHydration) status.textContent = 'Could not load saved channels. Check your provider connection and retry.'; }
    });
  } else setTimeout(refreshGuideInBackground, 500);
}

applyCode.addEventListener('click', () => {
  if (!pendingSetup) return;
  applySetup(pendingSetup);
  if (parent !== window && pendingSetup.addons) {
    postToParent({ type: 'tiktaktv:import-addons', addons: pendingSetup.addons });
  }
  clearReview();
  codeField.value = '';
  saveCode.disabled = true;
  showCodeStatus('Friend Code setup applied.');
});

let torboxOperation = 0;
function clearTorboxLibrary() {
  torboxOperation++;
  torboxFiles.replaceChildren();
  torboxStatus.hidden = true;
}
torboxKey.addEventListener('input', clearTorboxLibrary);
torboxKey.addEventListener('change', setupChanged);

async function torboxRequest(path, data) {
  const response = await fetch('/api/torbox/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store'
  });
  if (response.status === 401 || response.status === 403) throw new Error('TorBox rejected this API key or request.');
  if (!response.ok) throw new Error('TorBox returned HTTP ' + response.status + '.');
  const body = await response.json();
  if (!body.success) throw new Error('TorBox could not complete this request.');
  return body.data;
}

document.getElementById('torboxRefresh').addEventListener('click', async () => {
  clearTorboxLibrary();
  const current = torboxOperation;
  const key = torboxKey.value.trim();
  torboxStatus.hidden = false;
  if (!key) {
    torboxStatus.textContent = 'Enter a TorBox API key or import it with a Friend Code.';
    return;
  }
  torboxStatus.textContent = 'Loading TorBox library…';
  try {
    const torrents = await torboxRequest('library', { apiKey: key });
    if (current !== torboxOperation) return;
    let found = 0;
    for (const torrent of torrents || []) {
      if (!torrent.download_finished) continue;
      for (const file of torrent.files || []) {
        const name = file.short_name || file.name;
        if (!name || !/\.(mp4|webm|ogv|mov|m4v)$/i.test(name)) continue;
        found++;
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.textContent = name;
        button.addEventListener('click', async () => {
          const playback = begin();
          try {
            const url = await torboxRequest('play', { apiKey: key, torrentId: Number(torrent.id), fileId: Number(file.id) });
            if (playback !== operation || current !== torboxOperation) return;
            selected = null;
            showSchedule();
            play(mediaUrl(url), name, false);
            title.scrollIntoView({ block: 'nearest' });
          } catch {
            if (playback === operation && current === torboxOperation) {
              torboxStatus.textContent = 'TorBox could not open this file.';
            }
          }
        });
        row.append(button);
        torboxFiles.append(row);
      }
    }
    torboxStatus.textContent = found ? 'Choose a file to play.' : 'No browser-compatible videos found in the first 100 TorBox items.';
  } catch {
    if (current === torboxOperation) torboxStatus.textContent = 'Could not load TorBox. Check your API key and connection.';
  }
});

window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== location.origin) return;
  if (event.data?.type === 'tiktaktv:addons-applied') showCodeStatus('Friend Code setup applied to your add-ons.');
  if (event.data?.type === 'tiktaktv:addons-error') showCodeStatus('Could not apply shared add-ons. Your other imported categories are available.');
});


window.addEventListener('message', async event => {
  if (parent === window || event.source !== parent || event.origin !== location.origin) return;
  if (event.data?.type === 'tiktaktv:setup-saved') { showCodeStatus(event.data.deviceOnly ? 'Setup saved on this device. Sign in to sync with your TV.' : 'Setup saved to your account. Sign in on your other device to load it.'); return; }
  if (event.data?.type === 'tiktaktv:setup-save-error') { showCodeStatus('Setup applied here. Account sync failed; use Sync now to retry before switching devices.'); return; }
  if (event.data?.type !== 'tiktaktv:account-setup') return;
  await window.setupStorageReady;
  window.applyingAccountSetup = true;
  try {
    const raw = structuredClone(event.data.setup);
    if (raw.liveTv) {
      // A matching browser cache can supply listings immediately. A different
      // playlist starts a fresh guide download without showing stale listings.
      const sameSource = raw.liveTv.hydrateFromSources &&
        (sameProvider(raw.liveTv.xtream, XtreamSetup.export()) ||
          !raw.liveTv.xtream && !XtreamSetup.export()) &&
        (raw.liveTv.playlistUrl || '') === (portableLiveTvExtras.playlistUrl || '');
      const sameChannels = sameSource || JSON.stringify(raw.liveTv.channels) === JSON.stringify(channels.map(channel=>({...channel,url:channel.url.href})));
      if (sameSource) raw.liveTv.channels = channels.map(channel=>({...channel,url:channel.url.href}));
      raw.liveTv.programs = sameChannels ? Array.from(programs) : [];
      raw.liveTv.guideUpdatedAt = sameChannels ? guideUpdatedAt : 0;
      raw.liveTv.guideSchema = sameChannels ? guideSchema : 0;
    }
    if (Object.keys(raw).length) applySetup(importableSetup(raw));
    window.accountSetupReady = true;
  } catch { showCodeStatus('The saved account setup could not be applied. Your local setup is kept.'); }
  finally {
    window.applyingAccountSetup = false;
    postToParent({type:'tiktaktv:account-setup-applied'});
  }
});
