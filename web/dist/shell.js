'use strict';

function postToParent(message) {
  const bridge = new URLSearchParams(location.search).get('bridge');
  if(parent===window || !bridge)return;
  parent.postMessage({...message,bridge},location.origin);
}

(() => {
  if (new URLSearchParams(location.search).has('embedded')) document.documentElement.classList.add('embedded');
  const panels = Array.from(document.querySelectorAll('[data-screen]'));
  const links = document.querySelectorAll('[data-route]');
  const clock = document.getElementById('guideClock');
  const formatter = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

  function route(event) {
    const hash = location.hash.slice(1);
    const screen = ({ channels: 'live', guideGrid: 'live', sources: 'settings',
      onDemand: 'demand', friend: 'settings', friendSetup: 'settings' })[hash] || hash;
    const friend = hash === 'friend' || hash === 'friendSetup';
    document.documentElement.classList.toggle('friend-mode', friend);
    document.querySelector('[data-screen="settings"] > h1').textContent = friend ? 'Friend Codes' : 'Settings';
    const current = panels.some(panel => panel.dataset.screen === screen) ? screen : 'live';
    for (const panel of panels) panel.hidden = panel.dataset.screen !== current;
    for (const link of links) {
      if (link.dataset.route === current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (hash !== 'main') window.scrollTo(0, 0);
    if (event && parent !== window) postToParent({ type: 'tiktaktv:route', page: friend ? 'friend' : current });
  }

  function updateClock() {
    clock.textContent = formatter.format(new Date());
  }

  window.addEventListener('hashchange', route);
  window.addEventListener('tiktaktv:watch', () => {
    if (document.querySelector('[data-screen="live"]').hidden) location.hash = 'live';
  });
  route();
  updateClock();
  setInterval(updateClock, 15_000);
})();
