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
}

function mediaUrl(value, base) {
  const url = new URL(value, base);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Use an HTTP or HTTPS media URL.');
  }
  if (location.protocol === 'https:' && url.protocol !== 'https:') {
    throw new Error('This website requires an HTTPS media URL.');
  }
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
  const matches = channels.filter(channel =>
    (filterMode === 'all' || (filterMode === 'favorites' ? favorites.has(channel.url.href) : channel.group === groups[Number(filterMode)])) &&
    (channel.name + ' ' + channel.group).toLowerCase().includes(term));
  list.replaceChildren();
  count.textContent = matches.length + (matches.length === 1 ? ' channel' : ' channels') +
    (matches.length > 250 ? ' · Showing the first 250. Search to narrow the list.' : '');
  drawGuide(matches);
  for (const channel of matches.slice(0, 250)) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = channel.name;
    if (channel.group) {
      const group = document.createElement('small');
      group.textContent = channel.group;
      button.append(group);
    }
    button.setAttribute('aria-current', String(channel === selected));
    button.addEventListener('click', () => {
      tune(channel);
      button.setAttribute('aria-current', 'true');
    });
    row.append(button);
    list.append(row);
  }
}

function updateGroups() {
  groups = Array.from(new Set(channels.map(channel => channel.group).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  filterMode = 'all';
  groupFilter.replaceChildren(new Option('All channels', 'all'), new Option('Favorites', 'favorites'));
  groups.forEach((group, index) => groupFilter.append(new Option(group, String(index))));
  groupFilter.disabled = !channels.length;
  groupFilter.value = filterMode;
}

groupFilter.addEventListener('change', () => {
  filterMode = groupFilter.value;
  renderChannels();
});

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
  earlier.disabled = later.disabled = !programs.size || !channels.length;
  if (earlier.disabled) {
    grid.textContent = 'Import an M3U playlist and XMLTV guide to see programme listings.';
    return;
  }
  const start = Math.floor(Date.now() / halfHour) * halfHour + guideOffset * halfHour;
  const end = start + 6 * halfHour;
  const slot = halfHour / 6;
  const table = document.createElement('div');
  table.className = 'timeline';
  const header = document.createElement('div');
  header.className = 'timelineRow timelineHeader';
  for (let index = 0; index < 6; index++) {
    const time = document.createElement('span');
    time.style.gridColumn = (index * 6 + 2) + ' / span 6';
    time.textContent = clock.format(start + index * halfHour);
    header.append(time);
  }
  table.append(header);
  for (const channel of matches.slice(0, 250)) {
    const row = document.createElement('div');
    row.className = 'timelineRow';
    const button = document.createElement('button');
    button.className = 'timelineChannel';
    button.textContent = channel.name;
    button.addEventListener('click', () => tune(channel));
    row.append(button);
    const entries = programs.get(channel.id) || [];
    for (const entry of entries) {
      if (entry.end <= start || entry.start >= end || entry.end <= entry.start) continue;
      const replay = Catchup.url(channel, entry, Date.now());
      const cell = document.createElement(replay ? 'button' : 'span');
      if (replay) {
        cell.type = 'button';
        cell.setAttribute('aria-label', 'Replay ' + entry.name);
        cell.addEventListener('click', () => playReplay(channel, entry, replay));
      }
      cell.className = 'timelineProgram';
      const from = Math.max(0, Math.floor((entry.start - start) / slot)) + 2;
      const to = Math.min(36, Math.floor((entry.end - start) / slot)) + 2;
      cell.style.gridColumn = from + ' / ' + Math.max(from + 1, to);
      cell.style.gridRow = '1';
      cell.title = clock.format(entry.start) + ' · ' + entry.name;
      cell.textContent = entry.name;
      row.append(cell);
    }
    table.append(row);
  }
  grid.replaceChildren(table);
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
}

function useChannels(entries) {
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

function play(url, name, fromPlaylist) {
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
    hls.loadSource(url.href);
    hls.attachMedia(video);
  } else {
    video.src = url.href;
    start();
  }
}

video.addEventListener('playing', () => { status.textContent = 'Playing'; });
video.addEventListener('error', () => {
  status.textContent = 'Could not play this stream. Check the URL and whether your browser supports its format.';
});
search.addEventListener('input', renderChannels);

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
      let response;
      try {
        response = await fetch(url, { signal: request.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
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
      else loadChannels(content, response.url || url.href);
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

function xmltvTimestamp(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s+([+-]\d{4}|Z))?$/.exec(value || '');
  if (!match) return NaN;
  const [, year, month, day, hour, minute, second, offset = 'Z'] = match;
  const zone = offset === 'Z' ? offset : offset.slice(0, 3) + ':' + offset.slice(3);
  return Date.parse(year + '-' + month + '-' + day + 'T' + hour + ':' + minute + ':' + second + zone);
}

function parseGuide(content) {
  const guide = new DOMParser().parseFromString(content, 'application/xml');
  if (guide.documentElement.localName !== 'tv') throw new Error('Choose a valid XMLTV file.');
  const byChannel = new Map();
  for (const entry of guide.querySelectorAll('programme')) {
    const id = entry.getAttribute('channel');
    const start = xmltvTimestamp(entry.getAttribute('start'));
    const end = xmltvTimestamp(entry.getAttribute('stop'));
    const name = entry.querySelector('title')?.textContent.trim();
    if (!id || !name || !Number.isFinite(start)) continue;
    if (!byChannel.has(id)) byChannel.set(id, []);
    const categories = Array.from(entry.querySelectorAll('category'), node => node.textContent.trim()).filter(Boolean);
    byChannel.get(id).push({ start, end, name, categories });
  }
  for (const entries of byChannel.values()) {
    entries.sort((a, b) => a.start - b.start);
    entries.forEach((entry, index) => {
      if (!Number.isFinite(entry.end)) entry.end = entries[index + 1]?.start ?? entry.start;
    });
  }
  return byChannel;
}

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

let guideImport = 0;
document.getElementById('guide').addEventListener('change', async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  const current = ++guideImport;
  guideStatus.hidden = false;
  guideStatus.textContent = 'Reading guide…';
  try {
    const entries = parseGuide(await file.text());
    if (current !== guideImport) return;
    if (!entries.size) throw new Error('No programme listings were found.');
    programs = entries;
    showSchedule();
    renderChannels();
    setupChanged();
    guideStatus.textContent = 'Guide loaded. Listings appear for channels with matching TV guide IDs.';
  } catch (error) {
    if (current === guideImport) guideStatus.textContent = error.message;
  }
});
setInterval(showSchedule, 60_000);

const codeField = document.getElementById('friendCode');
const codeStatus = document.getElementById('codeStatus');
const applyCode = document.getElementById('applyCode');
const saveCode = document.getElementById('saveCode');
const torboxKey = document.getElementById('torboxKey');
const torboxStatus = document.getElementById('torboxStatus');
const torboxFiles = document.getElementById('torboxFiles');
const sectionNames = { collections: 'Collections', addons: 'Add-ons', torbox: 'TorBox with its API key', liveTv: 'Live TV' };
let pendingSetup = null;

function showCodeStatus(message) {
  codeStatus.hidden = false;
  codeStatus.textContent = message;
}

function importableSetup(data) {
  const setup = {};
  if (data.liveTv) {
    if (!Array.isArray(data.liveTv.channels) || !Array.isArray(data.liveTv.programs)) {
      throw new Error('The Live TV setup is invalid.');
    }
    setup.liveTv = {
      channels: data.liveTv.channels.map(channel => {
        if (typeof channel.name !== 'string' || typeof channel.group !== 'string' ||
            typeof channel.id !== 'string' || typeof channel.url !== 'string') {
          throw new Error('The Friend Code contains an invalid channel.');
        }
        return { ...channel, url: mediaUrl(channel.url), catchup: Catchup.validate(channel.catchup) };
      }),
      favorites: new Set((data.liveTv.favorites || []).map(value => mediaUrl(value).href)),
      calendar: CalendarSetup.validate(data.liveTv.calendar),
      xtream: data.liveTv.xtream ? XtreamSetup.validate(data.liveTv.xtream) : null,
      programs: new Map(data.liveTv.programs.map(([id, entries]) => {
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
function exportSetup() {
  const setup = CatalogSetup.export();
  const xtream = XtreamSetup.export();
  const calendar = CalendarSetup.export();
  if (channels.length || programs.size || xtream || calendar.length) setup.liveTv = {
    channels: channels.map(channel => ({ ...channel, url: channel.url.href })),
    programs: Array.from(programs), xtream, favorites: Array.from(favorites), calendar
  };
  if (torboxKey.value.trim()) setup.torbox = { apiKey: torboxKey.value.trim() };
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

function applySetup(setup) {
  if (setup.liveTv) {
    channels = setup.liveTv.channels;
    window.dispatchEvent(new Event('channelschanged'));
    programs = setup.liveTv.programs;
    favorites = setup.liveTv.favorites;
    XtreamSetup.apply(setup.liveTv.xtream);
    CalendarSetup.apply(setup.liveTv.calendar);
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
    torboxKey.value = setup.torbox.apiKey;
    clearTorboxLibrary();
  }
  CatalogSetup.apply(setup);
  setupChanged();
}

applyCode.addEventListener('click', () => {
  if (!pendingSetup) return;
  applySetup(pendingSetup);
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
