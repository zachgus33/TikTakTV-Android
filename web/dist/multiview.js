'use strict';

(() => {
  const add = document.getElementById('addPane');
  const container = document.getElementById('multiviewPanes');
  const info = document.getElementById('multiviewStatus');
  const layout = document.getElementById('multiviewLayout');
  const capacities = { single: 1, side: 2, stack: 2, 'three-left': 3, 'three-top': 3, 'three-equal': 3, grid: 4, 'four-left': 4 };
  const panes = [];
  let active;
  try {
    const saved = localStorage.getItem('tiktaktv-multiview-layout');
    if (Object.hasOwn(capacities, saved)) layout.value = saved;
  } catch {
    // Layout selection remains available when browser storage is disabled.
  }

  function update() {
    const capacity = capacities[layout.value];
    container.dataset.layout = layout.value;
    panes.forEach((pane, index) => {
      const visible = index < capacity;
      pane.panel.hidden = !visible;
      if (!visible) pane.video.muted = true;
    });
    if (active?.panel.hidden) selectPane(panes[0]);
    add.disabled = panes.length === 4;
    info.hidden = !!channels.length;
  }

  layout.addEventListener('change', () => {
    update();
    try { localStorage.setItem('tiktaktv-multiview-layout', layout.value); } catch {}
  });

  function selectPane(pane) {
    active = pane;
    for (const other of panes) {
      const focused = other === pane;
      other.panel.classList.toggle('active-pane', focused);
      other.video.muted = !focused;
      other.sound.textContent = focused ? 'Sound on' : 'Listen';
      other.sound.setAttribute('aria-pressed', String(focused));
    }
  }

  function reset(pane) {
    pane.generation++;
    pane.preparing?.abort();
    pane.preparing = null;
    clearTimeout(pane.retry);
    pane.retry = null;
    if (pane.hls) pane.hls.destroy();
    pane.hls = null;
    pane.video.pause();
    pane.video.removeAttribute('src');
    pane.video.load();
    pane.notice.textContent = '';
  }

  function reconnect(pane, channel, generation) {
    if (generation !== pane.generation || pane.retry) return;
    if (pane.attempts >= 3) {
      pane.failed.add(channel.url.href);
      const matchName = value => value.toLowerCase().replace(/\b(?:4k|uhd|fhd|hd|sd|hevc)\b/g, '').replace(/\s+/g, ' ').trim();
      const eventBackup = pane.event && SportsHub.channelsFor(pane.event).find(hit=>!pane.failed.has(hit.channel.url.href))?.channel;
      const backup = eventBackup || channels.find(candidate => matchName(candidate.name) === matchName(channel.name) &&
        !pane.failed.has(candidate.url.href));
      if (backup) {
        pane.attempts = 0;
        pane.select.value = String(channels.indexOf(backup));
        pane.heading.textContent = backup.name;
        startChannel(pane, backup);
      } else {
        pane.notice.textContent = 'Could not reconnect. Select the channel to try again.';
      }
      return;
    }
    pane.notice.textContent = 'Reconnecting…';
    pane.retry = setTimeout(() => {
      pane.retry = null;
      if (generation !== pane.generation) return;
      startChannel(pane, channel);
    }, Math.min(1000 * 2 ** pane.attempts, 8000));
  }

  async function startChannel(pane, channel) {
    reset(pane);
    pane.attempts++;
    const generation = pane.generation;
    pane.channel = channel;
    const video = pane.video;
    const preparing = new AbortController();
    pane.preparing = preparing;
    let source;
    try { source = await prepareProviderPlayback(channel.url, { signal: preparing.signal }); }
    catch { if (generation === pane.generation) reconnect(pane, channel, generation); return; }
    if (generation !== pane.generation) return;
    pane.preparing = null;
    const direct = /\.(mp4|webm|ogg|ogv|mov|m4v)$/i.test(channel.url.pathname);
    const start = () => video.play().catch(() => {
      if (!video.error && generation === pane.generation) pane.notice.textContent = 'Press Play to begin.';
    });
    if (!direct && !video.canPlayType('application/vnd.apple.mpegurl') && window.Hls && Hls.isSupported()) {
      pane.hls = new Hls();
      pane.hls.on(Hls.Events.MANIFEST_PARSED, start);
      pane.hls.on(Hls.Events.ERROR, (_, data) => {
        if (data.fatal) reconnect(pane, channel, generation);
      });
      pane.hls.loadSource(source);
      pane.hls.attachMedia(video);
    } else {
      video.src = source;
      start();
    }
  }

  function populate(pane) {
    const term = pane.search.value.trim().toLowerCase();
    const matches = [];
    for (let index = 0; index < channels.length; index++) {
      const channel = channels[index];
      if (pane.group.value !== 'all' && channel.group !== pane.group.value) continue;
      if (term && !channel.name.toLowerCase().includes(term)) continue;
      matches.push(index);
    }
    pane.offset = Math.min(pane.offset, Math.max(0, Math.ceil(matches.length / 100) - 1) * 100);
    pane.select.replaceChildren(new Option('Choose a channel', ''));
    for (const index of matches.slice(pane.offset, pane.offset + 100)) {
      const channel = channels[index];
      const current = (programs.get(channel.id) || []).find(entry => entry.start <= Date.now() && entry.end > Date.now());
      pane.select.append(new Option(channel.name + (current ? ' · ' + current.name : ''), String(index)));
    }
    const selectedIndex = channels.indexOf(pane.channel);
    if (matches.slice(pane.offset, pane.offset + 100).includes(selectedIndex)) pane.select.value = String(selectedIndex);
    pane.previous.disabled = pane.offset === 0;
    pane.next.disabled = pane.offset + 100 >= matches.length;
    pane.total.textContent = matches.length.toLocaleString() + ' channels';
  }

  function populateGroups(pane) {
    pane.group.replaceChildren(new Option('All groups', 'all'));
    for (const group of Array.from(new Set(channels.map(channel => channel.group)))) {
      pane.group.append(new Option(group || 'Uncategorized', group));
    }
    if (pane.group.options.length > 1) pane.group.selectedIndex = 1;
    pane.offset = 0;
    populate(pane);
  }

  add.addEventListener('click', () => {
    if (add.disabled) return;
    SportsHub.requestSport('all');
    const panel = document.createElement('article');
    panel.tabIndex = 0;
    panel.setAttribute('aria-label', 'Multiview screen ' + (panes.length + 1));
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Multiview channel');
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Remove screen';
    const sound = document.createElement('button');
    sound.type = 'button';
    sound.textContent = 'Listen';
    const fullscreen = document.createElement('button');
    fullscreen.type = 'button';
    fullscreen.textContent = 'Fullscreen';
    const group = document.createElement('select');
    group.setAttribute('aria-label', 'Multiview group');
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Find a channel';
    search.setAttribute('aria-label', 'Find a multiview channel');
    const previous = document.createElement('button');
    previous.type = 'button';
    previous.textContent = 'Previous';
    const next = document.createElement('button');
    next.type = 'button';
    next.textContent = 'Next';
    const total = document.createElement('small');
    const toolbar = document.createElement('div');
    toolbar.className = 'paneToolbar';
    const picker = document.createElement('details');
    picker.className = 'panePicker';
    picker.open = true;
    const heading = document.createElement('summary');
    heading.textContent = 'Choose a sports event';
    const options = document.createElement('div');
    options.className = 'paneControls';
    const modeTabs = document.createElement('div');
    modeTabs.className = 'paneModeTabs';
    const sportsTab = document.createElement('button'); sportsTab.type='button';sportsTab.textContent='Sports';
    const channelsTab = document.createElement('button');channelsTab.type='button';channelsTab.textContent='Channels';
    modeTabs.append(sportsTab,channelsTab);
    const channelChoices = document.createElement('div');channelChoices.className='paneChannelChoices';channelChoices.hidden=true;
    channelChoices.append(group, search, select, previous, total, next);
    const eventChoices = document.createElement('div');eventChoices.className='paneSportsChoices';
    const eventFilter = document.createElement('select');eventFilter.setAttribute('aria-label','Sports event filter');
    eventFilter.append(new Option('Live now','live'),new Option('All events','all'),new Option('My Sports','my'));
    const eventSport = document.createElement('select');eventSport.setAttribute('aria-label','Multiview sport');
    eventSport.append(new Option('All sports','all'));
    for(const sport of SportsHub.sports)eventSport.append(new Option(sport,sport));
    const eventSearch=document.createElement('input');eventSearch.type='search';eventSearch.placeholder='Find a team or event';
    eventSearch.setAttribute('aria-label','Find a multiview sports event');
    const eventStatus=document.createElement('p');eventStatus.setAttribute('role','status');
    const eventList=document.createElement('div');eventList.className='paneSportsEvents';
    const eventMore=document.createElement('button');eventMore.type='button';eventMore.textContent='Show more events';eventMore.hidden=true;
    const eventChannels=document.createElement('div');eventChannels.className='paneEventChannels';
    eventChoices.append(eventFilter,eventSport,eventSearch,eventStatus,eventList,eventMore,eventChannels);
    options.append(modeTabs,eventChoices,channelChoices);
    picker.append(heading, options);
    toolbar.append(picker, sound, fullscreen, close);
    const video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.muted = true;
    video.preload = 'none';
    video.setAttribute('aria-label', 'Multiview video');
    const notice = document.createElement('p');
    notice.setAttribute('role', 'status');
    panel.append(toolbar, video, notice);
    const pane = { panel, picker, heading, eventChoices, channelChoices, eventFilter, eventSport, eventSearch, eventStatus, eventList, eventMore, eventLimit:60, eventChannels, event: null, select, group, search, previous, next, total, offset: 0, video, sound, notice, hls: null, generation: 0, attempts: 0, retry: null, channel: null, failed: new Set() };
    populateGroups(pane);
    renderSports(pane);
    panes.push(pane);
    container.append(panel);
    if (panes.length > capacities[layout.value]) {
      layout.value = panes.length === 2 ? 'side' : panes.length === 3 ? 'three-left' : 'grid';
    }
    update();
    selectPane(pane);
    eventSearch.focus();
    sportsTab.setAttribute('aria-pressed','true');channelsTab.setAttribute('aria-pressed','false');
    sportsTab.addEventListener('click',()=>{channelChoices.hidden=true;eventChoices.hidden=false;
      sportsTab.setAttribute('aria-pressed','true');channelsTab.setAttribute('aria-pressed','false');renderSports(pane);SportsHub.refresh();});
    channelsTab.addEventListener('click',()=>{channelChoices.hidden=false;eventChoices.hidden=true;
      sportsTab.setAttribute('aria-pressed','false');channelsTab.setAttribute('aria-pressed','true');});
    eventFilter.addEventListener('change',()=>{pane.eventLimit=60;renderSports(pane);});
    eventSport.addEventListener('change',()=>{pane.eventLimit=60;SportsHub.requestSport(eventSport.value);renderSports(pane);});
    eventSearch.addEventListener('input',()=>{pane.eventLimit=60;renderSports(pane);});
    eventMore.addEventListener('click',()=>{pane.eventLimit+=60;renderSports(pane);});
    panel.addEventListener('pointerdown', () => selectPane(pane));
    panel.addEventListener('focusin', () => selectPane(pane));
    sound.addEventListener('click', () => selectPane(pane));
    fullscreen.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (panel.requestFullscreen) await panel.requestFullscreen();
        else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      } catch {
        notice.textContent = 'Use the video controls to enter fullscreen.';
      }
    });
    let searchTimer;
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { pane.offset = 0; populate(pane); }, 100);
    });
    group.addEventListener('change', () => { pane.offset = 0; populate(pane); });
    previous.addEventListener('click', () => { pane.offset -= 100; populate(pane); });
    next.addEventListener('click', () => { pane.offset += 100; populate(pane); });
    select.addEventListener('change', () => {
      reset(pane);
      pane.channel = select.value === '' ? null : channels[Number(select.value)];
      pane.attempts = 0;
      pane.failed.clear();
      if (pane.channel) {
        pane.event = null;
        pane.heading.textContent = pane.channel.name;
        pane.picker.open = false;
      }
      if (pane.channel) startChannel(pane, pane.channel);
    });
    video.addEventListener('playing', () => { pane.attempts = 0; pane.notice.textContent = ''; });
    video.addEventListener('error', () => {
      if (pane.channel) reconnect(pane, pane.channel, pane.generation);
    });
    video.addEventListener('volumechange', () => {
      if (!video.muted && video.volume > 0 && active !== pane) selectPane(pane);
    });
    close.addEventListener('click', () => {
      reset(pane);
      panes.splice(panes.indexOf(pane), 1);
      panel.remove();
      if (active === pane) selectPane(panes[0]);
      update();
      add.focus();
    });
  });

  function chooseEventChannel(pane,event,channel) {
    reset(pane);
    pane.event=event;pane.channel=channel;pane.attempts=0;pane.failed.clear();
    pane.heading.textContent=event?.title||channel.name;pane.picker.open=false;
    pane.select.value=String(channels.indexOf(channel));
    selectPane(pane);startChannel(pane,channel);
  }
  function renderSports(pane) {
    const events=SportsHub.list({mode:pane.eventFilter.value,sport:pane.eventSport.value,query:pane.eventSearch.value,includeGeneric:true});
    pane.eventList.replaceChildren();pane.eventChannels.replaceChildren();
    pane.eventStatus.textContent=SportsHub.loading?'Updating sports…':events.length?events.length+' events':
      pane.eventFilter.value==='live'?'No live events. Choose All events for the schedule.':'No events match this filter.';
    pane.eventMore.hidden=events.length<=pane.eventLimit;
    for(const event of events.slice(0,pane.eventLimit)){
      pane.eventList.append(SportsHub.eventCard(event,picked=>{
        const hits=SportsHub.channelsFor(picked);
        if(hits.length===1){chooseEventChannel(pane,picked,hits[0].channel);return;}
        pane.eventChannels.replaceChildren();
        const title=document.createElement('strong');title.textContent=picked.title;pane.eventChannels.append(title);
        if(!hits.length){
          const message=document.createElement('p');message.textContent='No matched channel yet. Open the event in Sports to link a channel.';
          const open=document.createElement('button');open.type='button';open.textContent='Open event';
          open.addEventListener('click',()=>SportsHub.openEvent(picked));pane.eventChannels.append(message,open);
        }
        for(const hit of hits){
          const button=document.createElement('button');button.type='button';button.textContent=hit.channel.name+' · '+hit.reason;
          button.addEventListener('click',()=>chooseEventChannel(pane,picked,hit.channel));pane.eventChannels.append(button);
        }
      }));
    }
  }
  window.addEventListener('sportsupdated',()=>panes.forEach(renderSports));
  let multiviewOpen = location.hash === '#multiview';
  window.addEventListener('hashchange', () => {
    const open = location.hash === '#multiview';
    if (open && !multiviewOpen) {
      // A hidden single-channel preview must not keep a second audio stream
      // or provider connection running behind the selected multiview pane.
      begin();
      const preview = document.getElementById('video');
      preview.pause();
      if (hls) hls.destroy();
      hls = null;
      preview.removeAttribute('src');preview.load();
      for (const pane of panes) {
        if (pane.channel && !pane.hls && !pane.video.getAttribute('src') && !pane.preparing) startChannel(pane,pane.channel);
      }
    } else if (!open && multiviewOpen) {
      panes.forEach(reset);
    }
    multiviewOpen = open;
  });
  window.addEventListener('tiktaktv:watch', () => panes.forEach(reset));
  function addWatchingChannel(channel,event=null) {
    if(!channel)return;
    // Release the existing provider connection before starting the pane.
    begin();video.pause();if(hls)hls.destroy();hls=null;video.removeAttribute('src');video.load();
    location.hash='multiview';
    const existing=panes.find(pane=>pane.channel?.url.href===channel.url.href);
    if(existing){selectPane(existing);return;}
    let pane=panes.find(pane=>!pane.channel);
    if(!pane&&panes.length<4){add.click();pane=panes.at(-1);}
    if(!pane){info.hidden=false;info.textContent='All four screens are in use. Remove a screen to add '+channel.name+'.';return;}
    chooseEventChannel(pane,event,channel);
  }
  const watchingActions=Array.from(document.querySelectorAll('[data-add-current-multiview]'));
  const updateWatchingActions=()=>watchingActions.forEach(button=>{button.disabled=!selected;});
  watchingActions.forEach(button=>button.addEventListener('click',()=>addWatchingChannel(selected)));
  window.addEventListener('tiktaktv:watch',updateWatchingActions);
  window.addEventListener('channelschanged',updateWatchingActions);
  updateWatchingActions();
  window.addEventListener('sports:multiview',({detail})=>{
    const event=SportsHub.getEvent(detail.eventId);
    const channel=channels.find(item=>item.url.href===detail.channelUrl);
    if(!event||!channel)return;
    addWatchingChannel(channel,event);
  });
  update();
  window.addEventListener('guideupdated', () => panes.forEach(populate));
  window.addEventListener('channelschanged', () => {
    for (const pane of panes) {
      reset(pane);
      pane.channel = null;
      pane.heading.textContent = 'Choose a sports event';
      pane.event = null;
      pane.picker.open = true;
      populateGroups(pane);
      renderSports(pane);
    }
    update();
  });
})();
