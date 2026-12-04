'use strict';

window.XtreamSetup = (() => {
  const form = document.getElementById('xtreamForm');
  const message = document.getElementById('xtreamStatus');
  const library = document.getElementById('xtreamLibrary');
  const libraryStatus = document.getElementById('xtreamLibraryStatus');
  const kind = document.getElementById('xtreamKind');
  const query = document.getElementById('xtreamSearch');
  const titles = document.getElementById('xtreamTitles');
  const server = document.getElementById('xtreamServer');
  const user = document.getElementById('xtreamUser');
  const password = document.getElementById('xtreamPassword');
  const live = document.getElementById('xtreamLive');
  const vod = document.getElementById('xtreamVod');
  let login = null;
  let connection = 0;
  let browsing = 0;
  let providerItems = [];
  let cache = new Map();

  function validate(value) {
    if (typeof value?.server !== 'string' || typeof value.user !== 'string' ||
        typeof value.password !== 'string' || !value.user || !value.password ||
        typeof value.live !== 'boolean' || typeof value.vod !== 'boolean' || (!value.live && !value.vod)) {
      throw new Error('Enter a server, username, password and at least one content type.');
    }
    const url = mediaUrl(value.server);
    if (url.search || url.hash) throw new Error('Enter the provider’s base URL.');
    return { ...value, server: url.href.replace(/\/+$/, '') };
  }

  function endpoint(account, file) {
    const url = new URL(account.server + '/' + file);
    url.search = new URLSearchParams({ username: account.user, password: account.password });
    return url;
  }

  async function read(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const result = await fetch(url, {
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: controller.signal
      });
      if (!result.ok) throw new Error('Provider request failed.');
      return result;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function api(account, action, extra) {
    const url = endpoint(account, 'player_api.php');
    if (action) url.searchParams.set('action', action);
    for (const [key, value] of Object.entries(extra || {})) url.searchParams.set(key, value);
    return (await read(url)).json();
  }

  function stream(account, type, id, extension) {
    if (!/^\d+$/.test(String(id)) || !/^[a-z0-9]{2,8}$/i.test(extension)) throw new Error('Invalid provider stream.');
    const path = [type, account.user, account.password, id + '.' + extension].map(encodeURIComponent).join('/');
    return mediaUrl(account.server + '/' + path);
  }

  async function loadChannels(account) {
    const [rows, groups, details] = await Promise.all([
      api(account, 'get_live_streams'),
      api(account, 'get_live_categories').catch(() => []),
      api(account).catch(() => null)
    ]);
    if (!Array.isArray(rows)) throw new Error('Provider rejected the live TV request.');
    const groupNames = new Map((Array.isArray(groups) ? groups : []).map(group =>
      [String(group.category_id), String(group.category_name || '')]));
    return rows.filter(row => /^\d+$/.test(String(row?.stream_id))).map(row => ({
      url: stream(account, 'live', row.stream_id, 'm3u8'),
      name: String(row.name || 'Unnamed channel'),
      id: String(row.epg_channel_id || ''),
      group: groupNames.get(String(row.category_id)) || '',
      catchup: Number(row.tv_archive) === 1 ? Catchup.validate({
        type: 'xtream', days: Number(row.tv_archive_duration) || 1,
        timezone: details?.server_info?.timezone || ''
      }) : null
    }));
  }

  function playItem(type, id, extension, name) {
    try {
      const url = stream(login, type, id, extension);
      begin();
      selected = null;
      showSchedule();
      play(url, name, false);
      title.scrollIntoView({ block: 'nearest' });
    } catch {
      libraryStatus.textContent = 'Could not open this provider stream.';
    }
  }

  function itemButton(name, handler) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.addEventListener('click', handler);
    row.append(button);
    titles.append(row);
  }

  async function openSeries(series) {
    const current = ++browsing;
    const account = login;
    titles.replaceChildren();
    libraryStatus.textContent = 'Loading ' + series.name + '…';
    try {
      const info = await api(account, 'get_series_info', { series_id: series.id });
      if (current !== browsing) return;
      itemButton('Back to series', render);
      let episodes = 0;
      for (const season of Object.values(info?.episodes || {})) {
        for (const episode of Array.isArray(season) ? season : []) {
          if (!/^\d+$/.test(String(episode?.id))) continue;
          const name = String(episode.title || episode.id);
          itemButton(name, () => playItem('series', episode.id, episode.container_extension || 'mp4', name));
          episodes++;
        }
      }
      libraryStatus.textContent = episodes ? series.name : 'This series has no episodes.';
    } catch {
      if (current === browsing) {
        itemButton('Back to series', render);
        libraryStatus.textContent = 'Could not load episodes.';
      }
    }
  }

  function render() {
    ++browsing;
    titles.replaceChildren();
    const term = query.value.trim().toLowerCase();
    const matches = providerItems.filter(item => item.name.toLowerCase().includes(term));
    libraryStatus.textContent = matches.length > 100 ?
      'Showing the first 100 results. Search to narrow the list.' : matches.length + ' titles';
    for (const item of matches.slice(0, 100)) {
      itemButton(item.name, () => {
        if (item.type === 'series') openSeries(item);
        else playItem('movie', item.id, item.extension, item.name);
      });
    }
  }

  async function showLibrary() {
    const current = ++browsing;
    const account = login;
    const type = kind.value;
    titles.replaceChildren();
    libraryStatus.textContent = 'Loading provider library…';
    try {
      if (!cache.has(type)) {
        const rows = await api(account, type === 'movie' ? 'get_vod_streams' : 'get_series');
        if (current !== browsing) return;
        if (!Array.isArray(rows)) throw new Error();
        const field = type === 'movie' ? 'stream_id' : 'series_id';
        cache.set(type, rows.filter(row => /^\d+$/.test(String(row?.[field]))).map(row => ({
          type, id: row[field], name: String(row.name || 'Untitled'),
          extension: String(row.container_extension || 'mp4')
        })));
      }
      providerItems = cache.get(type);
      render();
    } catch {
      if (current === browsing) libraryStatus.textContent = 'Could not load the provider library.';
    }
  }

  function apply(account) {
    connection++;
    browsing++;
    login = account;
    cache = new Map();
    providerItems = [];
    server.value = login?.server || '';
    user.value = login?.user || '';
    password.value = login?.password || '';
    live.checked = login?.live ?? true;
    vod.checked = login?.vod ?? true;
    library.hidden = !login?.vod;
    titles.replaceChildren();
    libraryStatus.replaceChildren('Choose a catalog to load. ');
    if (login?.vod) {
      const load = document.createElement('button');
      load.type = 'button';
      load.textContent = 'Load provider library';
      load.addEventListener('click', showLibrary);
      libraryStatus.append(load);
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const current = ++connection;
    message.hidden = false;
    message.textContent = 'Connecting…';
    try {
      const account = validate({
        server: server.value.trim(), user: user.value, password: password.value,
        live: live.checked, vod: vod.checked
      });
      const entries = account.live ? await loadChannels(account) : [];
      const movies = account.live ? null : await api(account, 'get_vod_streams');
      if (!account.live && !Array.isArray(movies)) throw new Error('Provider rejected the library request.');
      if (current !== connection) return;
      if (account.live && !entries.length) throw new Error('The provider returned no channels.');
      if (account.live) useChannels(entries);
      apply(account);
      setupChanged();
      message.textContent = 'Provider connected.';
      if (account.vod) showLibrary();
      if (account.live) {
        const active = connection;
        const activeChannels = channels;
        try {
          const response = await read(endpoint(account, 'xmltv.php'));
          const guide = parseGuide(await response.text());
          if (connection === active && channels === activeChannels && guide.size) {
            programs = guide;
            showSchedule();
            renderChannels();
            setupChanged();
          }
        } catch {
          if (connection === active) message.textContent = 'Provider connected. XMLTV guide unavailable.';
        }
      }
    } catch {
      if (current === connection) message.textContent = 'Could not connect. Check the server, login and provider’s browser access.';
    }
  });

  kind.addEventListener('change', () => {
    providerItems = [];
    query.value = '';
    if (login?.vod) showLibrary();
  });
  query.addEventListener('input', () => { if (providerItems.length) render(); });
  return Object.freeze({ validate, apply, export: () => login });
})();
