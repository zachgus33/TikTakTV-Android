'use strict';

(() => {
  const add = document.getElementById('addPane');
  const container = document.getElementById('multiviewPanes');
  const info = document.getElementById('multiviewStatus');
  const panes = [];

  function update() {
    add.disabled = !channels.length || panes.length === 4;
    info.hidden = !!channels.length;
  }

  function reset(pane) {
    if (pane.hls) pane.hls.destroy();
    pane.hls = null;
    pane.video.pause();
    pane.video.removeAttribute('src');
    pane.video.load();
    pane.notice.textContent = '';
  }

  function choose(pane, channel) {
    reset(pane);
    if (!channel) return;
    const video = pane.video;
    const direct = /\.(mp4|webm|ogg|ogv|mov|m4v)$/i.test(channel.url.pathname);
    const start = () => video.play().catch(() => {
      if (!video.error) pane.notice.textContent = 'Press Play to begin.';
    });
    if (!direct && !video.canPlayType('application/vnd.apple.mpegurl') && window.Hls && Hls.isSupported()) {
      pane.hls = new Hls();
      pane.hls.on(Hls.Events.MANIFEST_PARSED, start);
      pane.hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) pane.notice.textContent = 'Could not open this stream.';
      });
      pane.hls.loadSource(channel.url.href);
      pane.hls.attachMedia(video);
    } else {
      video.src = channel.url.href;
      start();
    }
  }

  function populate(pane) {
    pane.select.replaceChildren(new Option('Choose a channel', ''));
    channels.forEach((channel, index) => pane.select.append(new Option(channel.name, String(index))));
  }

  add.addEventListener('click', () => {
    if (add.disabled) return;
    const panel = document.createElement('article');
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Multiview channel');
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Remove screen';
    const toolbar = document.createElement('div');
    toolbar.className = 'inputRow';
    toolbar.append(select, close);
    const video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.muted = true;
    video.preload = 'none';
    video.setAttribute('aria-label', 'Multiview video');
    const notice = document.createElement('p');
    notice.setAttribute('role', 'status');
    panel.append(toolbar, video, notice);
    const pane = { panel, select, video, notice, hls: null };
    populate(pane);
    panes.push(pane);
    container.append(panel);
    update();
    select.focus();
    select.addEventListener('change', () => choose(pane, select.value === '' ? null : channels[Number(select.value)]));
    video.addEventListener('error', () => { notice.textContent = 'Could not open this stream.'; });
    video.addEventListener('volumechange', () => {
      if (!video.muted && video.volume > 0) {
        for (const other of panes) {
          if (other !== pane) other.video.muted = true;
        }
      }
    });
    close.addEventListener('click', () => {
      reset(pane);
      panes.splice(panes.indexOf(pane), 1);
      panel.remove();
      update();
      add.focus();
    });
  });

  window.addEventListener('channelschanged', () => {
    for (const pane of panes) {
      reset(pane);
      populate(pane);
    }
    update();
  });
})();
