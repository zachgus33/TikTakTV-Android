import { SaxesParser } from 'saxes';

function timestamp(value) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s+([+-]\d{4}|Z))?$/.exec(value || '');
  if (!match) return NaN;
  const [, y, m, d, h, min, s, offset = 'Z'] = match;
  return Date.parse(y + '-' + m + '-' + d + 'T' + h + ':' + min + ':' + s +
    (offset === 'Z' ? offset : offset.slice(0, 3) + ':' + offset.slice(3)));
}

self.onmessage = async ({ data }) => {
  let timer;
  let reader;
  try {
    const wanted = new Set(data.ids);
    const unique = (pairs, keyOf) => {
      const values = new Map();
      for (const [raw,id] of pairs) {
        const key = keyOf(raw);
        if (key) values.set(key, values.has(key) && values.get(key) !== id ? null : id);
      }
      return values;
    };
    const normalized = value => String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const simpleName = value => normalized(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .replace(/^[a-z]{2,3}\s*[|:]\s*/,'').replace(/\+/g,' plus ')
      .replace(/\b(?:uhd|fhd|hd|sd|4k|2160p|1080p|720p)\b/g,'').replace(/[^a-z0-9]+/g,' ').trim();
    const aliases = unique(data.names || [], normalized);
    const simpleAliases = unique(data.names || [], simpleName);
    const idsByCase = unique([...wanted].map(id=>[id,id]), normalized);
    const mappings = new Map();
    let channelDefinition;
    const listings = new Map();
    const dirty = new Set();
    let current;
    let field = '';
    let text = '';
    let root = false;
    let bytes = 0;
    let total = 0;
    let seen = 0;
    let lastUpdate = performance.now();
    const parser = new SaxesParser();
    const cutoff = Date.now() - 8 * 86400000;
    const horizon = Date.now() + 15 * 86400000;

    function flush(done = false) {
      if (!done && performance.now() - lastUpdate < 500) return;
      const patch = [];
      for (const id of dirty) {
        const entries = listings.get(id);
        entries.sort((a, b) => a.start - b.start);
        for (let index = 0; index < entries.length - 1; index++) {
          if (entries[index].inferredEnd) entries[index].end = entries[index + 1].start;
        }
        patch.push([id, entries]);
      }
      self.postMessage({ type: done ? 'done' : 'batch', patch, bytes, total, seen });
      dirty.clear();
      lastUpdate = performance.now();
    }
    parser.on('opentag', node => {
      if (!root) {
        if (node.name !== 'tv') throw new Error('Choose an XMLTV guide.');
        root = true;
      }
      if (node.name === 'channel') channelDefinition = node.attributes.id;
      if (channelDefinition && node.name === 'display-name') { field = 'display-name'; text = ''; }
      if (node.name === 'programme') {
        const originalId = node.attributes.channel;
        const id = wanted.has(originalId) ? originalId : idsByCase.get(normalized(originalId)) || mappings.get(originalId) || originalId;
        const start = timestamp(node.attributes.start);
        const end = timestamp(node.attributes.stop);
        current = (!wanted.size || wanted.has(id)) && Number.isFinite(start) &&
          start < horizon && (!Number.isFinite(end) || end > cutoff) ?
          { id, start, end: Number.isFinite(end) ? end : start + 1800000, inferredEnd: !Number.isFinite(end), name: '', categories: [] } : null;
      }
      if (current && ['title', 'category', 'sub-title', 'desc'].includes(node.name)) {
        field = node.name;
        text = '';
      }
    });
    const append = value => { if (field) text += value; };
    parser.on('text', append);
    parser.on('cdata', append);
    parser.on('closetag', node => {
      if (channelDefinition && node.name === 'display-name') {
        const id = aliases.get(normalized(text)) || simpleAliases.get(simpleName(text));
        if (id) mappings.set(channelDefinition, id);
        field = '';
      }
      if (node.name === 'channel') channelDefinition = null;
      if (current && node.name === field) {
        if (field === 'title' && !current.name) current.name = text.trim();
        if (field === 'category') current.categories.push(text.trim());
        if (field === 'sub-title' && !current.subtitle) current.subtitle = text.trim().slice(0, 512);
        if (field === 'desc' && !current.description) current.description = text.trim().slice(0, 1024);
        field = '';
      }
      if (node.name !== 'programme') return;
      if (current?.name) {
        const { id, ...entry } = current;
        if (!listings.has(id)) listings.set(id, []);
        listings.get(id).push(entry);
        dirty.add(id);
        seen++;
      }
      current = null;
    });
    let stream;
    let decodedGzip = false;
    if (data.file) {
      stream = data.file.stream();
      total = data.file.size;
    } else {
      const controller = new AbortController();
      timer = setTimeout(() => controller.abort(), 180000);
      let sourceUrl = data.url;
      try {
        const prepared = await fetch('/api/media/register', { method: 'POST',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: data.url }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) });
        if (prepared.ok) sourceUrl = (await prepared.json()).url;
      } catch {}
      const response = await fetch(sourceUrl, {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer'
      });
      if (!response.ok) throw new Error('Guide download returned HTTP ' + response.status + '.');
      decodedGzip = /gzip/i.test((response.headers.get('content-encoding') || '') + (response.headers.get('x-content-decoded') || ''));
      total = Number(response.headers.get('content-length')) || 0;
      stream = response.body;
      if (!stream) throw new Error('This browser could not read the guide.');
    }
    // A compressed file can be imported directly. HTTP Content-Encoding is decoded by fetch.
    const gzip = /\.gz(?:$|\?)/i.test(data.file?.name || data.url || '');
    if (gzip && !decodedGzip) stream = stream.pipeThrough(new DecompressionStream('gzip'));
    reader = stream.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      parser.write(decoder.decode(chunk.value, { stream: true }));
      flush();
    }
    parser.write(decoder.decode()).close();
    if (!root) throw new Error('The XMLTV guide is empty.');
    flush(true);
  } catch (error) {
    self.postMessage({ type: 'error', message: error.message || 'Could not load guide.' });
    if (reader) await reader.cancel().catch(() => {});
  } finally {
    clearTimeout(timer);
  }
};
