'use strict';

(() => {
  function table(headers, rows) {
    const element=document.createElement('table');element.className='sportsTable';
    const head=document.createElement('thead');const tr=document.createElement('tr');
    for(const label of headers){const cell=document.createElement('th');cell.scope='col';cell.textContent=label;tr.append(cell);}
    head.append(tr);element.append(head);
    const body=document.createElement('tbody');
    for(const row of rows){const tr=document.createElement('tr');for(const value of row){const cell=document.createElement('td');cell.textContent=String(value??'');tr.append(cell);}body.append(tr);}
    element.append(body);return element;
  }
  function section(container,title) {
    const heading=document.createElement('h3');heading.textContent=title;container.append(heading);
  }
  window.addEventListener('sports:details',async({detail:{event,container}})=>{
    const league=SportsHub.catalog.find(item=>item.id===event.leagueId);
    if(!league?.path||!event.feedId)return;
    const status=document.createElement('p');status.textContent='Loading game details…';container.append(status);
    try{
      const body=await SportsHub.feed(league,'summary','?event='+encodeURIComponent(event.feedId),60000);
      if(!container.isConnected)return;
      status.remove();
      const teams=body.boxscore?.teams||[];
      if(teams.length){
        const names=teams.map(item=>item.team?.abbreviation||item.team?.displayName||'Team');
        const stats=Array.from(new Set(teams.flatMap(item=>(item.statistics||[]).map(stat=>stat.name))));
        const rows=stats.map(name=>{
          const values=teams.map(item=>(item.statistics||[]).find(stat=>stat.name===name));
          return [values.find(Boolean)?.label||name,...values.map(value=>value?.displayValue||'—')];
        });
        section(container,'Statistics');container.append(table(['Statistic',...names],rows));
      }
      if(body.scoringPlays?.length){
        section(container,'Scoring plays');
        for(const play of body.scoringPlays){
          const row=document.createElement('p');row.textContent=[play.clock?.displayValue,play.text].filter(Boolean).join(' · ');container.append(row);
        }
      }
      const rosters=body.boxscore?.players||[];
      for(const team of rosters){
        for(const group of team.statistics||[]){
          const players=group.athletes||[];if(!players.length)continue;
          section(container,(team.team?.displayName||'Team')+' · Players');
          container.append(table(['Player',...(group.labels||[])],players.map(player=>[player.athlete?.displayName||'',...(player.stats||[])])));
        }
      }
      if(!teams.length&&!body.scoringPlays?.length&&!rosters.length){
        const empty=document.createElement('p');empty.textContent='Detailed statistics are not available for this event yet.';container.append(empty);
      }
    }catch{if(container.isConnected)status.textContent='Game details could not update. Scores and matched channels are still available.';}
  });
  const dialog=document.getElementById('sportsTablesDialog');
  const select=document.getElementById('sportsTablesLeague');
  const status=document.getElementById('sportsTablesStatus');
  const container=document.getElementById('sportsTableBody');
  let request=0;
  for(const league of SportsHub.catalog.filter(item=>item.path&&!item.path.includes(':')))select.append(new Option(league.name,league.id));
  async function load(){
    const current=++request;container.replaceChildren();status.textContent='Loading table…';
    const league=SportsHub.catalog.find(item=>item.id===select.value);
    try{
      const body=await SportsHub.feed(league,'standings','',300000);if(current!==request)return;
      const groups=[];
      function visit(node){
        if(node.standings?.entries?.length)groups.push({name:node.name||league.name,entries:node.standings.entries});
        for(const child of node.children||[])visit(child);
      }
      visit(body);
      if(body.entries?.length)groups.push({name:league.name,entries:body.entries});
      for(const group of groups){
        section(container,group.name);
        const sample=group.entries[0]?.stats||[];
        const fields=sample.filter(stat=>['rank','wins','losses','ties','points','gamesPlayed','winPercent','gamesBehind','pointDifferential'].includes(stat.name)).slice(0,8);
        const rows=group.entries.map(entry=>[entry.team?.displayName||entry.team?.name||'',
          ...fields.map(field=>(entry.stats||[]).find(stat=>stat.name===field.name)?.displayValue||'—')]);
        container.append(table(['Team',...fields.map(field=>field.abbreviation||field.shortDisplayName||field.displayName||field.name)],rows));
      }
      status.textContent=groups.length?'':'No table is available for this competition.';
    }catch{if(current===request)status.textContent='Could not load the table. Choose another league or try again.';}
  }
  document.getElementById('sportsTables').addEventListener('click',()=>{dialog.showModal();load();});
  document.getElementById('sportsTablesClose').addEventListener('click',()=>dialog.close());
  select.addEventListener('change',load);
})();
