'use strict';

(() => {
  const dialog=document.getElementById('sportsFollowDialog');
  const sports=document.getElementById('sportsFollowSports');
  const leagues=document.getElementById('sportsLeagueChoices');
  const leagueSearch=document.getElementById('sportsLeagueSearch');
  const teamLeague=document.getElementById('sportsTeamLeague');
  const teamSearch=document.getElementById('sportsTeamSearch');
  const teams=document.getElementById('sportsTeamChoices');
  const status=document.getElementById('sportsTeamStatus');
  let roster=[];
  let request=0;
  function toggle(label,selected,action){
    const button=document.createElement('button');button.type='button';button.textContent=label;
    button.setAttribute('aria-pressed',String(selected));button.addEventListener('click',action);return button;
  }
  function render(){
    sports.replaceChildren();
    for(const sport of SportsHub.sports){
      sports.append(toggle(sport,SportsHub.preferences.sports.includes(sport),()=>{SportsHub.followSport(sport);render();}));
    }
    leagues.replaceChildren();const term=leagueSearch.value.trim().toLowerCase();
    for(const league of SportsHub.catalog.filter(item=>(item.name+' '+item.sport).toLowerCase().includes(term))){
      const row=document.createElement('div');row.className='sportsFollowRow';
      row.append(toggle(league.name+' · '+league.sport,SportsHub.preferences.leagues.includes(league.id),()=>{
        SportsHub.followLeague(league.id);render();
      }));
      const teamButton=document.createElement('button');teamButton.type='button';teamButton.textContent='Teams';
      teamButton.disabled=!league.path||league.path.includes(':');
      teamButton.addEventListener('click',()=>{teamLeague.value=league.id;loadTeams();teamSearch.scrollIntoView({block:'nearest'});});
      row.append(teamButton);leagues.append(row);
    }
    renderTeams();
  }
  function renderTeams(){
    const term=teamSearch.value.trim().toLowerCase();teams.replaceChildren();
    for(const team of roster.filter(item=>item.name.toLowerCase().includes(term))){
      const saved=SportsHub.preferences.teams.some(item=>item.id===team.id&&item.leagueId===team.leagueId);
      teams.append(toggle((saved?'Following · ':'Follow · ')+team.name,saved,()=>{SportsHub.followTeam(team);renderTeams();}));
    }
  }
  async function loadTeams(){
    const current=++request;roster=[];renderTeams();status.textContent='Loading teams…';
    const league=SportsHub.catalog.find(item=>item.id===teamLeague.value);
    if(!league?.path){status.textContent='Choose a league.';return;}
    try{
      const body=await SportsHub.feed(league,'teams','?limit=1000',86400000);
      if(current!==request)return;
      roster=(body.sports||[]).flatMap(sport=>(sport.leagues||[]).flatMap(item=>item.teams||[])).map(item=>item.team||item)
        .filter(team=>team.id&&team.displayName).map(team=>({id:String(team.id),name:team.displayName,
          abbr:team.abbreviation||'',logo:team.logos?.[0]?.href||'',leagueId:league.id}));
      status.textContent=roster.length?roster.length+' teams':'No team list is available for this competition.';
      renderTeams();
    }catch{if(current===request)status.textContent='Could not load teams. Try this league again.';}
  }
  for(const league of SportsHub.catalog.filter(item=>item.path&&!item.path.includes(':')))teamLeague.append(new Option(league.name,league.id));
  document.getElementById('sportsFollows').addEventListener('click',()=>{render();dialog.showModal();loadTeams();});
  document.getElementById('sportsFollowClose').addEventListener('click',()=>{dialog.close();SportsHub.refresh(true);});
  leagueSearch.addEventListener('input',render);
  teamSearch.addEventListener('input',renderTeams);
  teamLeague.addEventListener('change',loadTeams);
})();
