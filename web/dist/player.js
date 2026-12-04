'use strict';

const video = document.getElementById('video');
const status = document.getElementById('status');
const title = document.getElementById('now');
const search = document.getElementById('search');
const list = document.getElementById('channelList');
const count = document.getElementById('channelCount');
const schedule = document.getElementById('schedule');
const currentProgram = document.getElementById('currentProgram');
const nextProgram = document.getElementById('nextProgram');
const guideStatus = document.getElementById('guideStatus');
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
let programs = new Map();
let channels = [];
let selected = null;
let hls;
let operation = 0;
let request;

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
      pending = {
        name: (divider < 0 ? '' : line.slice(divider + 1).trim()) || 'Unnamed channel',
        id: (line.match(/\btvg-id="([^"]*)"/i) || [])[1] || '',
        group: (line.match(/\bgroup-title="([^"]*)"/i) || [])[1] || ''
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
  const matches = channels.filter(channel => (channel.name + ' ' + channel.group).toLowerCase().includes(term));
  list.replaceChildren();
  count.textContent = matches.length + (matches.length === 1 ? ' channel' : ' channels') +
    (matches.length > 250 ? ' · Showing the first 250. Search to narrow the list.' : '');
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
      begin();
      const previous = list.querySelector('[aria-current="true"]');
      if (previous) previous.setAttribute('aria-current', 'false');
      button.setAttribute('aria-current', 'true');
      selected = channel;
      showSchedule();
      play(channel.url, channel.name, true);
    });
    row.append(button);
    list.append(row);
  }
}

function begin() {
  if (request) request.abort();
  request = null;
  return ++operation;
}

function loadChannels(content, base) {
  const entries = parsePlaylist(content, base);
  if (!entries.length) throw new Error('No usable channel URLs were found in this playlist.');
  channels = entries;
  selected = null;
  showSchedule();
  search.value = '';
  search.disabled = false;
  renderChannels();
  status.textContent = 'Choose a channel to watch.';
}

function play(url, name, fromPlaylist) {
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
    byChannel.get(id).push({ start, end, name });
  }
  for (const entries of byChannel.values()) {
    entries.sort((a, b) => a.start - b.start);
    entries.forEach((entry, index) => {
      if (!Number.isFinite(entry.end)) entry.end = entries[index + 1]?.start ?? entry.start;
    });
  }
  return byChannel;
}

function showSchedule() {
  const entries = selected && programs.get(selected.id);
  schedule.hidden = !entries;
  if (!entries) return;
  const now = Date.now();
  const current = entries.find(entry => entry.start <= now && entry.end > now);
  const next = entries.find(entry => entry.start > now);
  currentProgram.textContent = current ? current.name : 'No current listing';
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
    guideStatus.textContent = 'Guide loaded. Listings appear for channels with matching TV guide IDs.';
  } catch (error) {
    if (current === guideImport) guideStatus.textContent = error.message;
  }
});
setInterval(showSchedule, 60_000);
