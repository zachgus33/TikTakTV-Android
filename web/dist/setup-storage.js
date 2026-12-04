'use strict';

(() => {
  let resolveReady;
  window.setupStorageReady = new Promise(resolve => { resolveReady = resolve; });
  const remember = document.getElementById('rememberSetup');
  const message = document.getElementById('storageStatus');
  const params = new URLSearchParams(location.search);
  const scope = params.get('scope');
  const key = scope ? 'account:' + scope : 'current';
  let database;
  let ready = false;
  let savedChanges = 0;
  let pending = Promise.resolve();
  let changedBeforeReady = false;
  let saveTimer;

  function writeMessage(text) {
    message.hidden = false;
    message.textContent = text;
  }

  function transaction(mode, operation) {
    return new Promise((resolve, reject) => {
      const tx = database.transaction('setup', mode);
      const request = operation(tx.objectStore('setup'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(commit, 250);
  }
  function commit() {
    const enabled = remember.checked;
    const revision = ++savedChanges;
    const snapshot = enabled ? exportSetup() : null;
    pending = pending.catch(() => {}).then(async () => {
      if (revision !== savedChanges) return;
      try {
        if (enabled) {
          await transaction('readwrite', store => store.put(snapshot, key));
        } else {
          await transaction('readwrite', store => store.delete(key));
        }
        if (revision === savedChanges) {
          writeMessage(enabled ? 'Setup saved on this browser.' : 'Saved setup removed from this browser.');
        }
      } catch {
        if (revision === savedChanges) writeMessage('Could not update saved setup on this browser.');
      }
    });
  }

  remember.addEventListener('change', () => {
    try { localStorage.setItem('tiktaktv-remember-setup', String(remember.checked)); } catch {}
    save();
  });
  window.addEventListener('setupchanged', () => {
    if (!ready) changedBeforeReady = true;
    else if (remember.checked) save();
  });

  try {
    const request = indexedDB.open('tiktaktv', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('setup');
    request.onsuccess = async () => {
      database = request.result;
      database.onversionchange = () => database.close();
      remember.checked = false;
      let enabled = true;
      try { enabled = localStorage.getItem('tiktaktv-remember-setup') !== 'false'; } catch {}
      try {
        let data = await transaction('readonly', store => store.get(key));
        // Legacy browser-wide setup belongs only to device mode, never to a signed-in account.
        if (!data && scope && params.get('device') === '1') data = await transaction('readonly', store => store.get('current'));
        if (data && !changedBeforeReady && enabled) {
          if (Object.keys(data).length) { window.applyingAccountSetup = true; try { applySetup(importableSetup(data)); } finally { window.applyingAccountSetup = false; } }
          remember.checked = true;
          writeMessage('Saved setup loaded.');
        }
      } catch {
        writeMessage('Could not load saved setup.');
      }
      remember.checked = enabled;
      ready = true;
      resolveReady();
      if (changedBeforeReady && enabled) save();
      remember.disabled = false;
    };
    request.onerror = () => { resolveReady(); writeMessage('This browser does not allow setup storage.'); };
  } catch {
    resolveReady();
    writeMessage('This browser does not allow setup storage.');
  }
})();
