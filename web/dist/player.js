'use strict';

const video = document.getElementById('video');
const status = document.getElementById('status');
const title = document.getElementById('now');
const search = document.getElementById('search');
const list = document.getElementById('channelList');
const count = document.getElementById('channelCount');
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
        group: (line.match(/\bgroup-title="([^"]*)"/i) || [])[1] || ''
      };
    } else if (line && !line.startsWith('#')) {
      try {
        const url = mediaUrl(line, base);
        entries.push({ url, name: pending ? pending.name : url.hostname, group: pending ? pending.group : '' });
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
