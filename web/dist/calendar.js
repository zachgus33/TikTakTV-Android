'use strict';

window.CalendarSetup = (() => {
  const date = document.getElementById('calendarDate');
  const favoriteOnly = document.getElementById('calendarFavorites');
  const savedOnly = document.getElementById('calendarSaved');
  const sportsOnly = document.getElementById('calendarSports');
  const status = document.getElementById('calendarStatus');
  const rows = document.getElementById('calendarEntries');
  let saved = new Map();
  let focusAfterRender;

  function dateInput(value) {
    return [
      value.getFullYear(),
      String(value.getMonth() + 1).padStart(2, '0'),
      String(value.getDate()).padStart(2, '0')
    ].join('-');
  }

  function key(entry) {
    return JSON.stringify([entry.channelUrl, entry.start, entry.name]);
  }

  function validate(entries) {
    if (entries == null) return [];
    if (!Array.isArray(entries)) throw new Error('Invalid calendar setup.');
    return entries.map(entry => {
      if (typeof entry?.name !== 'string' || typeof entry?.channel !== 'string' ||
          typeof entry.channelUrl !== 'string' || !Number.isFinite(entry.start) ||
          !Number.isFinite(entry.end) || entry.end <= entry.start ||
          Number.isNaN(new Date(entry.start).getTime()) || Number.isNaN(new Date(entry.end).getTime())) {
        throw new Error('Invalid saved programme.');
      }
      return { ...entry, channelUrl: mediaUrl(entry.channelUrl).href };
    });
  }

  function icsTime(time) {
    return new Date(time).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }

  function icsText(value) {
    return value.replace(/\\/g, '\\\\').replace(/\r\n|\n|\r/g, '\\n').replace(/[;,]/g, '\\$&');
  }

  function fold(line) {
    const encoder = new TextEncoder();
    const parts = [];
    let segment = '';
    let bytes = 0;
    for (const char of line) {
      const width = encoder.encode(char).length;
      if (bytes + width > 75) {
        parts.push(segment);
        segment = ' ';
        bytes = 1;
      }
      segment += char;
      bytes += width;
    }
    parts.push(segment);
    return parts.join('\r\n');
  }

  function exportEvent(entry) {
    const stamp = icsTime(Date.now());
    const signature = [entry.start, entry.channel, entry.name].join('|');
    let hash = 2166136261;
    for (const character of signature) hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
    const uid = icsTime(entry.start) + '-' + (hash >>> 0).toString(36) + '@tiktaktv';
    const body = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TikTakTV//Programme Calendar//EN',
      'BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + stamp,
      'DTSTART:' + icsTime(entry.start), 'DTEND:' + icsTime(entry.end),
      'SUMMARY:' + icsText(entry.name), 'DESCRIPTION:' + icsText(entry.channel),
      'END:VEVENT', 'END:VCALENDAR', ''
    ].map(fold).join('\r\n');
    const file = new Blob([body], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'TikTakTV-programme.ics';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function button(label, action) {
    const control = document.createElement('button');
    control.type = 'button';
    control.textContent = label;
    control.addEventListener('click', action);
    return control;
  }

  function listedSport(entry) {
    return (Array.isArray(entry.categories) ? entry.categories : []).some(category =>
      typeof category === 'string' && /\bsports?\b/i.test(category));
  }

  function scheduled(start, end) {
    const entries = new Map();
    if (!savedOnly.checked) {
      for (const channel of channels) {
        const channelUrl = channel.url.href;
        if (favoriteOnly.checked && !favorites.has(channelUrl)) continue;
        for (const event of programs.get(channel.id) || []) {
          if (event.start >= end) break;
          if (event.end <= start || event.end <= event.start || (sportsOnly.checked && !listedSport(event))) continue;
          const entry = { ...event, channel: channel.name, channelUrl };
          entries.set(key(entry), entry);
        }
      }
    }
    for (const [id, entry] of saved) {
      if (entry.start < end && entry.end > start && (!favoriteOnly.checked || favorites.has(entry.channelUrl)) &&
          (!sportsOnly.checked || listedSport(entry))) {
        entries.set(id, entry);
      }
    }
    return Array.from(entries.values()).sort((a, b) => a.start - b.start || a.channel.localeCompare(b.channel));
  }

  function render() {
    const start = new Date(date.value + 'T00:00:00');
    rows.replaceChildren();
    if (Number.isNaN(start.getTime())) {
      status.textContent = 'Choose a date.';
      return;
    }
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    const entries = scheduled(start.getTime(), end.getTime());
    status.textContent = entries.length > 150 ? 'Showing the first 150 programmes. Use filters to narrow the list.' :
      entries.length ? entries.length + ' programmes' : 'No programmes for this date and filter.';
    let focusTarget;
    for (const entry of entries.slice(0, 150)) {
      const id = key(entry);
      const row = document.createElement('li');
      const details = document.createElement('div');
      const name = document.createElement('strong');
      const when = document.createElement('small');
      const actions = document.createElement('div');
      actions.className = 'calendarActions';
      name.textContent = entry.name;
      when.textContent = clock.format(entry.start) + ' · ' + entry.channel;
      details.append(name, when);
      const picked = saved.has(id);
      const toggle = button(picked ? 'Remove programme' : 'Save programme', () => {
        if (picked) saved.delete(id);
        else saved.set(id, entry);
        focusAfterRender = id;
        setupChanged();
      });
      toggle.setAttribute('aria-pressed', String(picked));
      if (id === focusAfterRender) focusTarget = toggle;
      actions.append(toggle, button('Export calendar event', () => exportEvent(entry)));
      row.append(details, actions);
      rows.append(row);
    }
    if (focusAfterRender) {
      (focusTarget || savedOnly).focus();
      focusAfterRender = null;
    }
  }

  date.value = dateInput(new Date());
  for (const field of [date, favoriteOnly, savedOnly, sportsOnly]) field.addEventListener('change', render);
  window.addEventListener('setupchanged', render);
  render();

  return Object.freeze({
    validate,
    apply(entries) { saved = new Map(entries.map(entry => [key(entry), entry])); },
    export() { return Array.from(saved.values()); }
  });
})();
