'use strict';

window.SportsHub = (() => {
  const catalog = SportsCatalog.filter(league => !league.id.includes('$'));
  const leagueById = new Map(catalog.map(league => [league.id, league]));
  const defaults = ['football/nfl','football/college-football','basketball/nba','basketball/mens-college-basketball','basketball/womens-college-basketball','hockey/nhl','baseball/mlb','soccer/eng.1','soccer/uefa.champions'];
  const requestedSports=new Set();
  let preferences = { sports: [], leagues: [], teams: [], channels: {} };
  let events = new Map();
  let guideEvents = new Map();
  let channelIndex = new Map();
  let guideIndex = new Map();
  let channelByUrl = new Map();
  let indexedChannels;
  let matchCache = new Map();
  let revision = 0;
  let refreshGeneration = 0;
  let pending;
  let updated = 0;
  let loading = false;
  let failures = 0;
  const cache = new Map();
  const dayInput = document.getElementById('sportsDate');
  const view = document.getElementById('sportsView');
  const sportFilter = document.getElementById('sportsFilter');
  const search = document.getElementById('sportsSearch');
  const message = document.getElementById('sportsStatus');
  const cards = document.getElementById('sportsEvents');
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const {normalize, aliases, mentioned, guideText, networkNames, channelText, networkMatches} = SportsMatch;
  let indexing = false;
  const sports = Array.from(new Set(catalog.map(league => league.sport)));
  function dateValue(date) {
    return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
  }
  dayInput.value = dateValue(new Date());
  function button(label, action) {
    const node = document.createElement('button');
    node.type = 'button'; node.textContent = label;
    node.addEventListener('click', action); return node;
  }
  function notify() {
    window.dispatchEvent(new Event('sportsupdated'));
    render();
    const open=document.getElementById('sportsGameChannels');
    if(open && document.getElementById('sportsGame').open && !open.contains(document.activeElement)) {
      const event=events.get(open.dataset.eventId)||guideEvents.get(open.dataset.eventId);
      if(event)renderEventChannels(event,open);
    }
  }
  function following(event) {
    return preferences.sports.includes(event.sport) || preferences.leagues.includes(event.leagueId) ||
      event.teams.some(team => preferences.teams.some(saved => saved.leagueId === event.leagueId && saved.id === team.id));
  }
  function validate(value) {
    if (!value) return { sports: [], leagues: [], teams: [], channels: {} };
    if (!Array.isArray(value.sports) || !Array.isArray(value.leagues) || !Array.isArray(value.teams) ||
        value.sports.some(sport => !sports.includes(sport)) || value.leagues.some(id => !leagueById.has(id)) ||
        value.teams.some(team => typeof team?.id !== 'string' || typeof team.name !== 'string' || !leagueById.has(team.leagueId))) {
      throw new Error('Invalid sports follows.');
    }
    const links = {};
    for (const [key, url] of Object.entries(value.channels || {})) links[key] = mediaUrl(url).href;
    return { ...value, channels: links };
  }
  function save() {
    setupChanged();
    notify();
  }
  function selection() {
    const selected = new Set([...defaults, ...preferences.leagues, ...preferences.teams.map(team => team.leagueId)]);
    for (const league of catalog) if (preferences.sports.includes(league.sport)||requestedSports.has('all')||requestedSports.has(league.sport)) selected.add(league.id);
    if (sportFilter.value !== 'all') {
      for (const league of catalog) if (league.sport === sportFilter.value) selected.add(league.id);
    }
    return catalog.filter(league => selected.has(league.id) && league.path && !league.path.includes(':'));
  }
  let dbPromise;
  function database() {
    if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open('tiktaktv-sports', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('feeds');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return dbPromise;
  }
  async function stored(key, data) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('feeds', data ? 'readwrite' : 'readonly');
      const request = data ? tx.objectStore('feeds').put(data, key) : tx.objectStore('feeds').get(key);
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
    });
  }
  async function feed(league, resource, query = '', maxAge = 60000) {
    const key = league.path + '/' + resource + query;
    let saved = cache.get(key);
    if (!saved) {
      try { saved = await stored(key); if (saved) cache.set(key, saved); } catch {}
    }
    if (saved && Date.now() - saved.time < maxAge) return saved.body;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch((resource === 'standings' ? 'https://site.api.espn.com/apis/v2/sports/' : 'https://site.api.espn.com/apis/site/v2/sports/') + league.path + '/' + resource + query, {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer'
      });
      if (!response.ok) throw new Error('Sports feed unavailable.');
      const body = await response.json();
      const entry = { time: Date.now(), body };
      cache.set(key, entry);
      stored(key, entry).catch(() => {});
      return body;
    } catch (error) {
      if (saved) return saved.body;
      throw error;
    } finally { clearTimeout(timer); }
  }
  function parseEvents(body, league) {
    return (body.events || []).flatMap(raw => {
      const competitions = raw.competitions || [];
      const competition = competitions[0];
      if (!competition || !Number.isFinite(Date.parse(raw.date))) return [];
      const status = competition.status || raw.status || {};
      const teams = (competition.competitors || []).filter(side => side.team || side.athlete).map(side => {
        const team = side.team || side.athlete;
        return { id: String(team.id || side.id), name: team.displayName || team.fullName || team.name || '',
          short: team.shortDisplayName || team.name || '', nickname: team.name || '', abbr: team.abbreviation || '',
          logo: team.logo || team.logos?.[0]?.href || '', score: String(side.score?.displayValue ?? side.score ?? ''),
          homeAway: side.homeAway || '', leagueId: league.id };
      });
      const broadcasts = Array.from(new Set([
        ...(competition.broadcasts || []).flatMap(item => item.names || []),
        ...(competition.geoBroadcasts || []).map(item => item.media?.shortName).filter(Boolean)
      ]));
      return [{ id: league.id + ':' + raw.id, feedId: String(raw.id), leagueId: league.id, league: league.name,
        sport: league.sport, title: raw.name || raw.shortName, start: Date.parse(raw.date),
        end: Date.parse(raw.date) + league.minutes * 60000, state: status.type?.state || 'pre',
        status: status.type?.shortDetail || status.type?.detail || '', teams, broadcasts, guideChannels: [] }];
    });
  }
  async function refresh(force = false,prioritySport) {
    if (loading && !force && !prioritySport) return pending;
    if (!force && Date.now() - updated < 60000) return;
    const generation = ++refreshGeneration;
    loading = true; failures = 0;
    message.textContent = 'Updating scores and schedules…';
    const date = dayInput.value;
    const leagues = selection();
    if(prioritySport && prioritySport!=='all')leagues.sort((a,b)=>(a.sport===prioritySport?0:1)-(b.sport===prioritySport?0:1));
    const from = new Date(date + 'T12:00:00');
    const nextWeek = new Date(from); nextWeek.setDate(nextWeek.getDate()+7);
    const yesterday = new Date(from);yesterday.setDate(yesterday.getDate()-1);
    const today = date === dateValue(new Date());
    const dates = today ? dateValue(yesterday).replaceAll('-','') + '-' +
      (view.value === 'my' ? dateValue(nextWeek) : date).replaceAll('-','') : date.replaceAll('-','');
    let position = 0;
    pending = Promise.all(Array.from({ length: Math.min(4, leagues.length) }, async () => {
      while (position < leagues.length) {
        const league = leagues[position++];
        try {
          const body = await feed(league, 'scoreboard', '?dates=' + dates + '&limit=1000' + league.query, force ? 0 : 60000);
          if (generation !== refreshGeneration) return;
          for (const [id, event] of events) if (event.leagueId === league.id) events.delete(id);
          for (const event of parseEvents(body, league)) events.set(event.id, event);
          notify();
        } catch { if (generation === refreshGeneration) failures++; }
      }
    })).finally(() => {
      if (generation !== refreshGeneration) return;
      loading = false; updated = Date.now();
      reindex();
      notify();
    });
    return pending;
  }
  function tokenIndex(index, text, id) {
    for (const token of new Set(normalize(text).split(' ').filter(word => word.length >= 2))) {
      if (!index.has(token)) index.set(token, new Set());
      index.get(token).add(id);
    }
  }
  const guideWords = new Map();
  for(const league of catalog) for(const raw of league.words){
    const phrase=normalize(raw);const key=phrase.split(' ')[0];
    if(!guideWords.has(key))guideWords.set(key,[]);
    guideWords.get(key).push({phrase,league});
  }
  function guideLeague(entry) {
    const text = ' '+normalize(entry.name)+' ';
    for(const word of new Set(text.trim().split(' '))) for(const hit of guideWords.get(word)||[])
      if(text.includes(' '+hit.phrase+' '))return hit.league;
  }
  async function reindex() {
    const current = ++revision;
    indexing = true;
    const changed = indexedChannels !== channels;
    indexedChannels = channels;
    if(changed){
      guideIndex = new Map();channelIndex = new Map();
      channelByUrl = new Map(channels.map(channel=>[channel.url.href,channel]));
      matchCache.clear();
    }
    const terms = new Map();
    const channelTerms = new Map();
    if(changed){guideIndex = terms; channelIndex = channelTerms;}
    const from = new Date(dayInput.value + 'T00:00:00').getTime();
    const nextDay = new Date(dayInput.value + 'T00:00:00');nextDay.setDate(nextDay.getDate()+1);
    const until = nextDay.getTime();
    const found = new Map();
    const teamWords=new Set(Array.from(events.values()).flatMap(event=>event.teams.flatMap(team=>aliases(team).flatMap(name=>name.split(' ')))));
    const sportsWords=/\b(sports?|soccer|football|futbol|basketball|hockey|baseball|nfl|nba|nhl|mlb|liga|league|cricket|rugby|tennis|golf|racing|ufc|wwe|boxing)\b/i;
    for (let offset = 0; offset < channels.length; offset += 200) {
      for (const channel of channels.slice(offset, offset + 200)) {
        tokenIndex(channelTerms, channelText(channel.name), channel);
        for (const entry of programs.get(channel.id) || []) {
          if (entry.start >= until) break;
          if (entry.end < from) continue;
          const league = guideLeague(entry);
          const sportsTagged = (entry.categories || []).some(value => /sport/i.test(value));
          const text = guideText(entry);
          const relevant=sportsTagged || league || sportsWords.test(normalize(channel.name+' '+channel.group+' '+entry.name+' '+entry.subtitle)) ||
            normalize(text).split(' ').some(word=>teamWords.has(word));
          if(!relevant)continue;
          const row = { ...entry, channel, text: normalize(text) };
          tokenIndex(terms, text, row);
          if (!league && !sportsTagged) continue;
          const cleanTitle = entry.name.replace(/^(?:live\s*:?\s*)+/i,'').trim();
          const generic = normalize(cleanTitle).replace(/\b(?:live|football|soccer|futbol|sports?|coverage|programming)\b/g,'').trim();
          if (!generic && !league && !sportsTagged) continue;
          const teamSport = ['American Football','Basketball','Hockey','Baseball','Football','Rugby','Cricket','Volleyball','Lacrosse','Handball','Netball','Aussie Rules'].includes(league?.sport);
          const guideFallback=!generic || (league && [league.name,league.short].some(name=>normalize(name)===normalize(cleanTitle))) ||
            (teamSport && !/\s(?:v(?:s)?\.?|versus|at|@|[-–—])\s/i.test(entry.name));
          const id = 'guide:' + normalize(cleanTitle) + ':' + Math.floor(entry.start / 900000);
          if (!found.has(id)) found.set(id, {
            id, guideFallback:!!guideFallback, leagueId: league?.id || 'guide', league: league?.name || 'TV guide', sport: league?.sport || 'More Sports',
            title: cleanTitle, matchText: row.text, start: entry.start, end: entry.end, teams: [], broadcasts: [],
            state: entry.end < Date.now() ? 'post' : entry.start <= Date.now() ? 'in' : 'pre',
            status: '', guideChannels: []
          });
          found.get(id).guideChannels.push(channel.url.href);
        }
      }
      await new Promise(resolve => setTimeout(resolve, 0));
      if (current !== revision) return;
    }
    guideIndex = terms; channelIndex = channelTerms; guideEvents = found; matchCache.clear();
    indexing = false;
    notify();
  }
  function channelsFor(event) {
    if (matchCache.has(event.id)) return matchCache.get(event.id);
    const hits = new Map();
    const add = (channel, score, reason) => {
      if (!hits.has(channel.url.href) || hits.get(channel.url.href).score < score) hits.set(channel.url.href, { channel, score, reason });
    };
    const picked = preferences.channels[event.id] || preferences.channels['league:' + event.leagueId];
    const byUrl = channelByUrl;
    if (picked && byUrl.has(picked)) add(byUrl.get(picked), 100, 'Your channel');
    for (const url of event.guideChannels) if (byUrl.has(url)) add(byUrl.get(url), 90, 'TV guide');
    const candidates = new Set();
    for (const team of event.teams) {
      for (const name of aliases(team)) {
        for (const token of name.split(' ').filter(word => word.length >= 2)) {
          for (const row of guideIndex.get(token) || []) candidates.add(row);
        }
      }
    }
    for (const row of candidates) {
      if (row.start > event.end || row.end < event.start - 1800000) continue;
      if (event.teams.length >= 2 && event.teams.slice(0,2).every(team => mentioned(row.text, team))) add(row.channel, 90, 'Teams in TV guide');
    }
    const named = new Set();
    for (const team of event.teams) for (const name of aliases(team)) {
      for (const token of name.split(' ').filter(word => word.length >= 2)) {
        for (const channel of channelIndex.get(token) || []) named.add(channel);
      }
    }
    for (const channel of named) {
      if (event.teams.length >= 2 && event.teams.slice(0,2).every(team => mentioned(normalize(channel.name), team))) add(channel, 80, 'Teams in channel name');
    }
    for(const network of event.broadcasts){
      const possible=new Set();
      for(const name of networkNames(network)) for(const word of channelText(name).split(' ').filter(word=>word.length>=2))
        for(const channel of channelIndex.get(word)||[])possible.add(channel);
      for(const channel of possible) if(networkMatches(channel,network)) add(channel,40,'Broadcast network · check listing');
    }
    // A named team feed is a useful option even when its guide is missing.
    for(const channel of named){
      const text=normalize(channel.name);
      if(event.teams.some(team=>mentioned(text,team)))add(channel,30,'Team channel · check listing');
    }
    const result = Array.from(hits.values()).sort((a,b) => b.score-a.score).slice(0,100);
    matchCache.set(event.id, result);
    return result;
  }
  function list(options = {}) {
    const from = new Date(dayInput.value + 'T00:00:00').getTime();
    const query = normalize(options.query ?? search.value);
    const mode = options.mode || view.value;
    const sport = options.sport || sportFilter.value;
    const nextDay = new Date(dayInput.value + 'T00:00:00');
    nextDay.setDate(nextDay.getDate()+(mode === 'my' && dayInput.value === dateValue(new Date()) ? 7 : 1));
    const until = nextDay.getTime();
    const primary = Array.from(events.values()).filter(event => event.start < until &&
      (event.start >= from || event.state === 'in' && dayInput.value === dateValue(new Date())));
    const result = [...primary];
    const fallback = new Map();
    for (const guide of guideEvents.values()) {
      const title = guide.matchText || normalize(guide.title);
      const matched = primary.filter(event => Math.abs(event.start-guide.start) < 6*3600000 &&
        event.teams.length >= 2 && event.teams.slice(0,2).every(team => mentioned(title,team)))
        .sort((a,b)=>Math.abs(a.start-guide.start)-Math.abs(b.start-guide.start))[0];
      if (matched) {
        matched.guideChannels = Array.from(new Set(matched.guideChannels.concat(guide.guideChannels)));
        matchCache.delete(matched.id);
        continue;
      }
      if(guide.guideFallback && !options.includeGeneric)continue;
      const canonical = title.replace(/\b(?:live|nfl|nba|nhl|mlb|football|soccer)\b/g,'').replace(/\b(?:vs?|versus|at)\b/g,' ').replace(/\s+/g,' ').trim();
      const key = guide.leagueId + ':' + canonical;
      const existing = fallback.get(key);
      if (existing && Math.abs(existing.start-guide.start)<4*3600000) {
        existing.guideChannels = Array.from(new Set(existing.guideChannels.concat(guide.guideChannels)));
      } else fallback.set(key, {...guide,guideChannels:[...guide.guideChannels]});
    }
    result.push(...fallback.values());
    return result.filter(event => (sport === 'all' || event.sport === sport) &&
      (mode !== 'my' || following(event)) && (mode !== 'live' || event.state === 'in') &&
      (!query || normalize(event.title + ' ' + event.league).includes(query)))
      .sort((a,b) => (a.state==='in'?0:1)-(b.state==='in'?0:1) || a.start-b.start);
  }
  function teamIdentity(team) {
    const row=document.createElement('span');row.className='sportsTeam';
    const badge=document.createElement('span');badge.className='sportsTeamBadge';
    const fallback=document.createElement('span');fallback.className='sportsTeamInitials';
    fallback.textContent=team.abbr || team.name.split(/\s+/).map(word=>word[0]).slice(0,3).join('');
    badge.append(fallback);
    if(team.logo){
      try {
        const image=document.createElement('img');image.src=mediaUrl(team.logo).href;image.alt='';
        image.loading='lazy';image.decoding='async';
        image.addEventListener('load',()=>{fallback.hidden=true;});
        image.addEventListener('error',()=>{image.remove();fallback.hidden=false;});
        badge.append(image);
      }catch{}
    }
    const name=document.createElement('span');name.className='sportsTeamName';name.textContent=team.short||team.nickname||team.name;
    row.append(badge,name);return row;
  }
  function eventCard(event, action) {
    const row=document.createElement('button');row.type='button';row.className='sportsCard sportsEventRow';
    row.setAttribute('aria-label',event.title);
    const teams=document.createElement('span');teams.className='sportsTeams';
    if(event.teams.length>=2){
      for(const team of event.teams.slice(0,2))teams.append(teamIdentity(team));
    }else{
      const title=document.createElement('strong');title.textContent=event.title;
      teams.append(title);
      const source=document.createElement('small');source.textContent=event.league;teams.append(source);
    }
    const hiddenTitle=document.createElement('span');hiddenTitle.className='srOnly';hiddenTitle.textContent=event.title;
    const meta=document.createElement('span');meta.className='sportsEventMeta';
    const time=document.createElement('span');time.textContent=clock.format(event.start);
    if(event.state==='in'){
      const live=document.createElement('span');live.className='sportsLiveLabel';live.textContent='Live';meta.append(live);
    }else if(event.state==='post'){
      const final=document.createElement('span');final.textContent='Finished';meta.append(final);
    }
    const broadcast=document.createElement('small');broadcast.textContent=event.broadcasts.join(' · ');
    meta.append(time,broadcast);
    row.append(teams,meta,hiddenTitle);row.addEventListener('click',()=>action(event));return row;
  }
  let eventLimit=80;
  const more=document.getElementById('sportsMore');
  more.addEventListener('click',()=>{eventLimit+=80;render();});
  function render() {
    cards.replaceChildren();
    const visible=list();
    const groups=new Map();
    for(const event of visible.slice(0,eventLimit)){
      if(!groups.has(event.leagueId))groups.set(event.leagueId,{title:event.league,events:[]});
      groups.get(event.leagueId).events.push(event);
    }
    for(const [id,group] of Array.from(groups).sort((a,b)=>
      catalog.findIndex(league=>league.id===a[0])-catalog.findIndex(league=>league.id===b[0]))){
      const section=document.createElement('section');section.className='sportsLeagueGroup';
      const heading=document.createElement('h2');heading.textContent=group.title;
      section.append(heading);
      for(const event of group.events)section.append(eventCard(event,openEvent));
      cards.append(section);
    }
    more.hidden=visible.length<=eventLimit;
    message.textContent=loading?'Updating schedules…':visible.length?
      visible.length+(visible.length===1?' game or event':' games and events')+(failures?' · Some schedules could not update.':''):
      view.value==='my'?'Follow a team, league or sport to see your games here.':
      failures?'Schedules could not update. Saved and guide events are still available.':'No games for this date and filter.';
    updateShortcuts();
  }
  function updateShortcuts() {
    for(const button of document.querySelectorAll('[data-sports-view]'))button.setAttribute('aria-pressed',String(button.dataset.sportsView===view.value));
    for(const button of document.querySelectorAll('[data-sports-kind]'))button.setAttribute('aria-pressed',String(button.dataset.sportsKind===sportFilter.value));
    for(const button of document.querySelectorAll('[data-sports-day]'))button.setAttribute('aria-pressed',String(button.dataset.sportsDay===dayInput.value));
  }

  function openEvent(event) {
    const dialog = document.getElementById('sportsGame');
    const body = document.getElementById('sportsGameBody'); body.replaceChildren();
    const title = document.createElement('h2'); title.textContent=event.title;
    const info = document.createElement('p'); info.textContent=event.league+' · '+(event.status || clock.format(event.start));
    body.append(title,info);
    const scores=document.createElement('div');scores.className='sportsGameScores';
    for(const team of event.teams){
      const row=document.createElement('div');
      const name=teamIdentity({...team,short:team.name});
      const score=document.createElement('span');score.textContent=event.state==='pre'?'':team.score;
      row.append(name,score);scores.append(row);
    }
    body.append(scores);
    const leagueFollow=button((preferences.leagues.includes(event.leagueId)?'Unfollow ':'Follow ')+event.league,()=>{
      SportsHub.followLeague(event.leagueId);openEvent(event);
    });
    if(leagueById.has(event.leagueId))body.append(leagueFollow);
    for (const team of event.teams) {
      const followed=preferences.teams.some(saved=>saved.id===team.id && saved.leagueId===event.leagueId);
      body.append(button((followed?'Unfollow ':'Follow ')+team.name,()=>{
        preferences.teams=followed?preferences.teams.filter(saved=>saved.id!==team.id || saved.leagueId!==event.leagueId):
          preferences.teams.concat(team);
        save();openEvent(event);
      }));
    }
    const watching=document.createElement('div');watching.id='sportsGameChannels';watching.dataset.eventId=event.id;
    body.append(watching);renderEventChannels(event,watching);
    if(!dialog.open)dialog.showModal();
    const details=document.createElement('div');details.className='sportsGameDetails';body.append(details);
    window.dispatchEvent(new CustomEvent('sports:details',{detail:{event,container:details}}));
  }
  function renderEventChannels(event,container) {
    container.replaceChildren();
    const matches=channelsFor(event);
    const heading=document.createElement('h3');heading.textContent='Watch on your channels';container.append(heading);
    if (!matches.length) {const empty=document.createElement('p');empty.textContent=indexing?'Matching your '+channels.length.toLocaleString()+' channels…':'No exact game listing found in your saved guide. Search your channels below to link this game.';container.append(empty);}
    for (const hit of matches.slice(0,12)) {
      const row=document.createElement('div');row.className='sportsChannel';
      const name=document.createElement('span');name.textContent=hit.channel.name+' · '+hit.reason;
      row.append(name,button('Watch now',()=>{document.getElementById('sportsGame').close();tune(hit.channel);}),
        button('Add to Multiview',()=>{document.getElementById('sportsGame').close();window.dispatchEvent(new CustomEvent('sports:multiview',{detail:{eventId:event.id,channelUrl:hit.channel.url.href}}));}));
      container.append(row);
    }
    const picker=document.createElement('input');picker.type='search';picker.placeholder='Find a channel to link';picker.setAttribute('aria-label','Find a sports channel');
    const picks=document.createElement('div');let timer;
    picker.addEventListener('input',()=>{
      clearTimeout(timer);timer=setTimeout(()=>{
        picks.replaceChildren();const term=normalize(picker.value);if(term.length<2)return;
        for(const channel of channels.filter(channel=>normalize(channel.name).includes(term)).slice(0,20)){
          picks.append(button(channel.name,()=>{preferences.channels[event.id]=channel.url.href;matchCache.clear();save();openEvent(event);}));
        }
      },150);
    });
    container.append(picker,picks);
  }
  for(const sport of sports) sportFilter.append(new Option(sport,sport));
  const sportIcons={'American Football':'🏈','Basketball':'🏀','Hockey':'🏒','Baseball':'⚾','Football':'⚽','Rugby':'🏉','Tennis':'🎾','Golf':'⛳','Racing':'🏁','Fighting':'🥊','Cricket':'🏏'};
  for(const [value,label] of [['all','Games'],['my','My teams'],['live','Live now']]){
    const control=button(label,()=>{view.value=value;eventLimit=80;view.dispatchEvent(new Event('change'));});
    control.dataset.sportsView=value;document.getElementById('sportsViewShortcuts').append(control);
  }
  for(const value of ['all',...sports]){
    const control=button(value==='all'?'All sports':(sportIcons[value]||'')+' '+value,()=>{
      sportFilter.value=value;eventLimit=80;sportFilter.dispatchEvent(new Event('change'));
    });
    control.dataset.sportsKind=value;document.getElementById('sportsSportShortcuts').append(control);
  }
  for(let offset=-1;offset<=5;offset++){
    const day=new Date();day.setDate(day.getDate()+offset);
    const value=dateValue(day);
    const label=offset===-1?'Yesterday':offset===0?'Today':offset===1?'Tomorrow':new Intl.DateTimeFormat(undefined,{weekday:'short',day:'numeric'}).format(day);
    const control=button(label,()=>{dayInput.value=value;eventLimit=80;dayInput.dispatchEvent(new Event('change'));});
    control.dataset.sportsDay=value;document.getElementById('sportsDayShortcuts').append(control);
  }
  updateShortcuts();
  view.addEventListener('change',()=>{render();refresh(true);});
  sportFilter.addEventListener('change',()=>{updated=0;refresh(true);render();});
  search.addEventListener('input',render);
  dayInput.addEventListener('change',()=>{events.clear();updated=0;reindex();refresh(true);});
  document.getElementById('sportsRefresh').addEventListener('click',()=>refresh(true));
  document.getElementById('sportsGameClose').addEventListener('click',()=>document.getElementById('sportsGame').close());
  window.addEventListener('guideupdated',reindex);
  window.addEventListener('channelschanged',reindex);
  window.addEventListener('hashchange',()=>{if(['sports','multiview'].includes(location.hash.slice(1)))refresh();});
  setInterval(()=>{if(!document.hidden && ['sports','multiview'].includes(location.hash.slice(1)))refresh(true);},60000);

  return { list, refresh, channelsFor, eventCard, openEvent, following, catalog, sports, feed, validate,
    requestSport(sport){
      if(sport!=='all'&&!sports.includes(sport))return;
      if(requestedSports.has(sport))return pending;
      requestedSports.add(sport);updated=0;
      return refresh(false,sport);
    },
    export:()=>structuredClone(preferences), apply(value){preferences=validate(value);updated=0;matchCache.clear();notify();},
    getEvent:id=>events.get(id)||guideEvents.get(id), get loading(){return loading;},
    followLeague(id){preferences.leagues=preferences.leagues.includes(id)?preferences.leagues.filter(item=>item!==id):preferences.leagues.concat(id);updated=0;save();},
    followSport(sport){preferences.sports=preferences.sports.includes(sport)?preferences.sports.filter(item=>item!==sport):preferences.sports.concat(sport);updated=0;save();},
    followTeam(team){const existing=preferences.teams.some(saved=>saved.id===team.id&&saved.leagueId===team.leagueId);
      preferences.teams=existing?preferences.teams.filter(saved=>saved.id!==team.id||saved.leagueId!==team.leagueId):preferences.teams.concat(team);updated=0;save();},
    get preferences(){return preferences;}
  };
})();

queueMicrotask(() => {
  if (['sports','multiview'].includes(location.hash.slice(1))) window.SportsHub.refresh();
});
