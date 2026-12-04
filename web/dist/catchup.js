'use strict';

window.Catchup = (() => {
  function validate(value) {
    if (!value) return null;
    if (typeof value.type !== 'string' || !Number.isFinite(value.days) || value.days < 1 ||
        (value.source != null && typeof value.source !== 'string') ||
        (value.timezone != null && typeof value.timezone !== 'string')) {
      throw new Error('Invalid catch-up configuration.');
    }
    return value;
  }

  function fromAttributes(fields) {
    const type = fields.catchup?.toLowerCase();
    const source = fields['catchup-source'] || '';
    const days = Number(fields['catchup-days'] || fields.timeshift);
    if ((!type || type === 'none') && !source && !(days > 0)) return null;
    return { type: type || 'default', source, days: days > 0 ? days : 1,
      correction: Number(fields['catchup-correction']) || 0 };
  }

  function clockParts(timestamp, timeZone) {
    const options = {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    };
    let formatter;
    try {
      formatter = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: timeZone || undefined });
    } catch {
      formatter = new Intl.DateTimeFormat('en-GB', options);
    }
    const parts = Object.fromEntries(formatter.formatToParts(timestamp).map(part => [part.type, part.value]));
    return { Y: parts.year, m: parts.month, d: parts.day, H: parts.hour, M: parts.minute, S: parts.second };
  }

  function template(source, values, zone) {
    return source.replace(/\$?\{([A-Za-z]+)(?::([^}]+))?\}/g, (token, key, format) => {
      if (Object.hasOwn(values, key)) {
        if (!format) return values[key];
        if (key === 'duration' || key === 'offset') return Math.floor(values[key] / Math.max(1, Number(format) || 1));
        const date = clockParts(values[key] * 1000, zone || 'UTC');
        return format.replace(/[YmdHMS]/g, part => date[part]);
      }
      return /^[YmdHMS]$/.test(key) ? clockParts(values.start * 1000, zone)[key] : token;
    });
  }

  function url(channel, entry, now) {
    const config = channel?.catchup;
    if (!config || entry.start >= now || entry.end <= entry.start ||
        now - entry.start > config.days * 86400000) return null;
    const fix = (Number(config.correction) || 0) * 3600;
    const start = Math.floor(entry.start / 1000 + fix);
    const end = Math.floor(Math.min(now, entry.end) / 1000 + fix);
    const current = Math.floor(now / 1000);
    const duration = Math.max(60, end - start);
    const values = { start, utc: start, end, utcend: end,
      now: current, lutc: current, timestamp: current, duration, offset: current - start };
    try {
      const live = new URL(channel.url);
      const xtream = live.pathname.match(/^(.*?)(?:\/live)?\/([^/]+)\/([^/]+)\/(\d+)(?:\.[a-z0-9]+)?$/i);
      if (config.source && !['shift','timeshift','xc','xtream'].includes(config.type)) {
        const filled = template(config.source, values, config.timezone);
        return mediaUrl(config.type === 'append' || !/^https?:\/\//i.test(filled) ? live.href + filled : filled);
      }
      if (xtream && ['default','xtream','xc','shift','timeshift'].includes(config.type)) {
        const [, prefix, username, password, id] = xtream;
        const date = clockParts(start * 1000, config.timezone);
        const stamp = date.Y + '-' + date.m + '-' + date.d + ':' + date.H + '-' + date.M;
        live.pathname = prefix + '/timeshift/' + username + '/' + password + '/' +
          Math.max(1, Math.floor(duration / 60)) + '/' + stamp + '/' + id + '.m3u8';
      } else if (['default','shift','timeshift'].includes(config.type)) {
        live.searchParams.set('utc', start);
        live.searchParams.set('lutc', current);
      } else if (['flussonic','flussonic-hls','fs'].includes(config.type) && live.pathname.endsWith('.m3u8')) {
        live.pathname = live.pathname.replace(/\.m3u8$/, '-' + start + '-' + duration + '.m3u8');
      } else {
        return null;
      }
      return mediaUrl(live.href);
    } catch {
      return null;
    }
  }

  return Object.freeze({ validate, fromAttributes, url });
})();
