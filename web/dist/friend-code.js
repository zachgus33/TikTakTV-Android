'use strict';

window.FriendCode = (() => {
  const prefix = 'TTTV1.';
  const sections = ['collections', 'addons', 'torbox', 'liveTv'];
  const maxBytes = 8 * 1024 * 1024;

  function encode(setup, selected) {
    const data = {};
    for (const section of sections) {
      if (selected.includes(section) && Object.hasOwn(setup, section)) {
        data[section] = setup[section];
      }
    }
    if (!Object.keys(data).length) throw new Error('Choose at least one category with setup data.');
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    if (bytes.length > maxBytes) throw new Error('This setup exceeds the Friend Code size limit.');
    let binary = '';
    for (let start = 0; start < bytes.length; start += 8192) {
      binary += String.fromCharCode(...bytes.subarray(start, start + 8192));
    }
    return prefix + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  }

  function decode(input) {
    const code = input.trim();
    if (!code.startsWith(prefix) || code.length > prefix.length + Math.ceil(maxBytes * 4 / 3)) {
      throw new Error('This Friend Code is invalid or uses a different version.');
    }
    try {
      const payload = code.slice(prefix.length);
      if (!/^[A-Za-z0-9_-]+$/.test(payload)) throw new Error();
      const bytes = Uint8Array.from(atob(payload.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (!data || typeof data !== 'object' || Array.isArray(data) ||
          !Object.keys(data).length || Object.keys(data).some(section => !sections.includes(section))) {
        throw new Error();
      }
      return data;
    } catch {
      throw new Error('This Friend Code could not be read.');
    }
  }

  return Object.freeze({ encode, decode });
})();
