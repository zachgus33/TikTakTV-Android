'use strict';

window.CatalogSetup = (() => {
  let addons = [];
  let collections = [];
  let browsing = 0;
  const catalogStatus = document.getElementById('catalogStatus');
  const installed = document.getElementById('installedAddons');
  const catalogs = document.getElementById('addonCatalogs');
  const items = document.getElementById('catalogItems');
  const collectionList = document.getElementById('collections');

  async function json(url) {
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('The add-on returned HTTP ' + response.status + '.');
    return response.json();
  }

  function button(label, action) {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    item.addEventListener('click', action);
    return item;
  }

  function row(list, ...children) {
    const entry = document.createElement('li');
    entry.append(...children);
    list.append(entry);
  }

  function manifestUrl(raw) {
    const url = mediaUrl(raw.replace(/^stremio:\/\//i, 'https://'));
    if (!url.pathname.endsWith('/manifest.json')) throw new Error('Use a manifest.json URL.');
    return url;
  }

  function validate(section, entries) {
    if (!Array.isArray(entries)) throw new Error('This category must contain a list.');
    if (section === 'addons') {
      for (const addon of entries) {
        if (typeof addon?.url !== 'string' || typeof addon.manifest?.name !== 'string' ||
            typeof addon.manifest.id !== 'string') throw new Error('Invalid add-on data.');
        manifestUrl(addon.url);
      }
    } else {
      for (const collection of entries) {
        if (typeof collection?.title === 'string' && Array.isArray(collection.folders)) continue;
        if (typeof collection?.name !== 'string' || !Array.isArray(collection.items) ||
            collection.items.some(item => typeof item?.id !== 'string' || typeof item.type !== 'string' ||
              typeof item.name !== 'string')) throw new Error('Invalid collection data.');
      }
    }
    return entries;
  }

  function resource(addon, name, type, id) {
    const path = name + '/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json';
    const url = manifestUrl(addon.url);
    url.pathname = url.pathname.slice(0, -'manifest.json'.length) + path;
    return url;
  }

  function playableAddons(item) {
    return addons.filter(addon => Array.isArray(addon.manifest.resources) &&
      addon.manifest.resources.some(entry => entry === 'stream' || (entry?.name === 'stream' &&
        (!entry.types?.length || entry.types.includes(item.type)) &&
        (!entry.idPrefixes?.length || entry.idPrefixes.some(prefix => item.id.startsWith(prefix))))));
  }

  async function findStreams(item) {
    const current = ++browsing;
    items.replaceChildren();
    catalogStatus.textContent = 'Finding streams for ' + item.name + '…';
    const responses = await Promise.allSettled(playableAddons(item).map(addon =>
      json(resource(addon, 'stream', item.type, item.id))));
    if (current !== browsing) return;
    const streams = responses.flatMap(result => result.status === 'fulfilled' &&
      Array.isArray(result.value.streams) ? result.value.streams : []);
    let playable = 0;
    for (const stream of streams) {
      try {
        const url = mediaUrl(stream.url);
        playable++;
        row(items, button(stream.name || stream.title || 'Play stream', () => {
          begin();
          selected = null;
          showSchedule();
          play(url, item.name, false);
          title.scrollIntoView({ block: 'nearest' });
        }));
      } catch {
        // The browser player accepts direct HTTP media sources.
      }
    }
    catalogStatus.textContent = playable ? item.name : 'No browser-compatible streams were returned.';
  }

  function displayItem(item) {
    const playItem = button(item.name, () => findStreams(item));
    if (!collections.length) {
      row(items, playItem);
      return;
    }
    const save = document.createElement('select');
    save.setAttribute('aria-label', 'Save ' + item.name + ' to a collection');
    save.append(new Option('Save to collection', ''));
    collections.forEach((collection, index) => save.append(new Option(collection.name, String(index))));
    save.addEventListener('change', () => {
      if (save.value === '') return;
      const collection = collections[Number(save.value)];
      if (!collection.items.some(entry => entry.id === item.id && entry.type === item.type)) collection.items.push(item);
      save.value = '';
      renderCollections();
      setupChanged();
    });
    row(items, playItem, save);
  }

  async function browse(addon, catalog) {
    const current = ++browsing;
    items.replaceChildren();
    catalogStatus.textContent = 'Loading ' + (catalog.name || catalog.id) + '…';
    try {
      const data = await json(resource(addon, 'catalog', catalog.type, catalog.id));
      if (current !== browsing) return;
      const metas = Array.isArray(data.metas) ? data.metas : [];
      metas.filter(item => typeof item?.id === 'string' && typeof item.type === 'string' &&
        typeof item.name === 'string').slice(0, 100).forEach(displayItem);
      catalogStatus.textContent = items.children.length ? catalog.name || catalog.id : 'This catalog has no titles.';
    } catch {
      if (current === browsing) catalogStatus.textContent = 'Could not load this catalog.';
    }
  }

  function renderAddons() {
    ++browsing;
    installed.replaceChildren();
    catalogs.replaceChildren();
    items.replaceChildren();
    for (const addon of addons) {
      row(installed, addon.manifest.name, ' ', button('Remove', () => {
        addons = addons.filter(entry => entry !== addon);
        renderAddons();
        setupChanged();
      }));
      for (const catalog of Array.isArray(addon.manifest.catalogs) ? addon.manifest.catalogs : []) {
        if (typeof catalog?.type !== 'string' || typeof catalog.id !== 'string') continue;
        row(catalogs, button(catalog.name || catalog.id, () => browse(addon, catalog)));
      }
    }
    catalogStatus.textContent = catalogs.children.length ? 'Choose a catalog.' : 'Install an add-on to browse its catalogs.';
  }

  function renderCollections() {
    collectionList.replaceChildren();
    for (const collection of collections) {
      if (Array.isArray(collection.folders)) { row(collectionList, document.createTextNode(collection.title)); continue; }
      row(collectionList, button(collection.name + ' (' + collection.items.length + ')', () => {
        ++browsing;
        items.replaceChildren();
        collection.items.forEach(displayItem);
        catalogStatus.textContent = collection.name;
      }));
    }
  }

  document.getElementById('addonForm').addEventListener('submit', async event => {
    event.preventDefault();
    const input = document.getElementById('addonUrl');
    try {
      const url = manifestUrl(input.value.trim());
      const addon = { url: url.href, manifest: await json(url) };
      validate('addons', [addon]);
      addons = addons.filter(entry => entry.url !== addon.url).concat(addon);
      renderAddons();
      setupChanged();
      input.value = '';
    } catch {
      catalogStatus.textContent = 'Could not install this add-on. Check the manifest URL and browser access.';
    }
  });

  document.getElementById('collectionForm').addEventListener('submit', event => {
    event.preventDefault();
    const input = document.getElementById('collectionName');
    const name = input.value.trim();
    if (!name || collections.some(collection => collection.name === name)) return;
    collections.push({ name, items: [] });
    renderCollections();
    setupChanged();
    input.value = '';
  });

  return Object.freeze({
    validate,
    export() {
      const setup = {};
      if (addons.length) setup.addons = addons;
      if (collections.length) setup.collections = collections;
      return setup;
    },
    apply(setup) {
      if (setup.addons) {
        addons = setup.addons;
        renderAddons();
      }
      if (setup.collections) {
        collections = setup.collections;
        renderCollections();
      }
    }
  });
})();

window.addEventListener('message', event => {
  if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'tiktaktv:addons' ||
      !Array.isArray(event.data.addons)) return;
  try {
    const addons = event.data.addons.map(addon => ({
      ...addon,
      manifest: addon.manifest || { id: addon.url, name: addon.name || 'Add-on' }
    }));
    const setup = { addons: CatalogSetup.validate('addons', addons) };
    if (Array.isArray(event.data.collections)) setup.collections = CatalogSetup.validate('collections', event.data.collections);
    CatalogSetup.apply(setup);
  } catch {
    // Invalid host data leaves the current configuration intact.
  }
});
