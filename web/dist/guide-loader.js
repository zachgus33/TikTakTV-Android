'use strict';

let guideWorker;
let cancelGuideRequest;
let guideUrl = '';
let guideUpdatedAt = 0;
let guideSchema = 0;
let guideLoading = false;

function cancelGuide() {
  if (guideWorker) {
    guideWorker.terminate();
    guideWorker = null;
  }
  guideLoading = false;
  if (cancelGuideRequest) {
    cancelGuideRequest();
    cancelGuideRequest = null;
  }
}

function loadGuide(source) {
  cancelGuide();
  guideLoading = true;
  const worker = new Worker('guide-worker.js');
  guideWorker = worker;
  const currentChannels = channels;
  const touched = new Set();
  const prior = new Map();
  const previousUrl = guideUrl;
  guideUrl = source.url || '';
  guideStatus.hidden = false;
  guideStatus.textContent = programs.size ? 'Updating guide. Saved listings are available.' : 'Downloading guide…';
  document.getElementById('guideProgress').textContent = guideStatus.textContent;
  renderChannels();
  showSchedule();
  return new Promise((resolve, reject) => {
    cancelGuideRequest = () => {
      for (const [id, entries] of prior) {
        if (entries) programs.set(id, entries);
        else programs.delete(id);
      }
      guideUrl = previousUrl;
      reject(new Error('Guide update cancelled.'));
    };
    function stop() {
      worker.terminate();
      if (guideWorker === worker) guideWorker = null;
      guideLoading = false;
      cancelGuideRequest = null;
    }
    function failed(message) {
      if (guideWorker !== worker) return;
      // Restore the last complete guide if a download ends partway through.
      for (const [id, entries] of prior) {
        if (entries) programs.set(id, entries);
        else programs.delete(id);
      }
      guideUrl = previousUrl;
      stop();
      guideStatus.textContent = message;
      document.getElementById('guideProgress').textContent = programs.size ?
        'Guide update failed. Showing saved listings.' : message;
      renderChannels();
      showSchedule();
      reject(new Error(message));
    }
    worker.onerror = () => failed('Could not read the guide. Try updating it again.');
    worker.onmessage = ({ data }) => {
      if (guideWorker !== worker || currentChannels !== channels) {
        worker.terminate();
        return;
      }
      if (data.type === 'error') { failed(data.message); return; }
      if (data.type === 'done' && !data.seen) {
        failed('The guide downloaded, but no listings matched these channels.');
        return;
      }
      for (const [id, entries] of data.patch) {
        if (!touched.has(id)) prior.set(id, programs.get(id));
        touched.add(id);
        programs.set(id, entries);
      }
      const downloaded = (data.bytes / 1048576).toFixed(1) + ' MB';
      const progress = data.type === 'done' ? 'Guide updated · ' + touched.size.toLocaleString() + ' channels' :
        'Updating guide · ' + downloaded + ' · ' + data.seen.toLocaleString() + ' programmes';
      guideStatus.textContent = progress;
      document.getElementById('guideProgress').textContent = progress;
      renderChannels();
      showSchedule();
      if (data.type !== 'done') return;
      // Commit the complete replacement, including channels no longer listed.
      const replacement = new Map();
      for (const id of touched) replacement.set(id, programs.get(id));
      programs = replacement;
      guideUpdatedAt = Date.now();
      guideSchema = 2;
      stop();
      setupChanged();
      window.dispatchEvent(new Event('guideupdated'));
      resolve();
    };
    worker.postMessage({
      ...source, ids: Array.from(new Set(channels.map(channel => channel.id).filter(Boolean))),
      names: channels.map(channel => [channel.name.toLowerCase().replace(/\s+/g, ' ').trim(), channel.id]).filter(([, id]) => id)
    });
  });
}

function refreshGuideInBackground() {
  if (!guideUrl || guideLoading || programs.size && guideSchema >= 2 && Date.now() - guideUpdatedAt < 6 * 3600000) return;
  loadGuide({ url: guideUrl }).catch(() => {});
}

document.getElementById('refreshGuide').addEventListener('click', () => {
  if (guideUrl) loadGuide({ url: guideUrl }).catch(() => {});
  else {
    location.hash = 'settings';
    document.getElementById('guide').focus();
  }
});
setInterval(refreshGuideInBackground, 5 * 60000);
