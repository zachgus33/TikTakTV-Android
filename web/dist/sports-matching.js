'use strict';
// Network spellings follow NuvioPlusIPTV SportsMatcher.kt (GPL-3.0).
window.SportsMatch = (() => {
 const networks = {"fox":["fox"],"cbs":["cbs"],"nbc":["nbc"],"abc":["abc"],"espn":["espn"],"espn2":["espn2","espn 2"],"espnu":["espnu","espn u"],"espnews":["espnews","espn news"],"espn plus":["espn plus"],"espn deportes":["espn deportes"],"fs1":["fs1","fox sports 1"],"fs2":["fs2","fox sports 2"],"nfl net":["nfl network","nfl net","nfln"],"nfl network":["nfl network","nfl net","nfln"],"nfln":["nfl network","nfl net","nfln"],"nba tv":["nba tv","nbatv"],"nhl net":["nhl network","nhl net"],"nhl network":["nhl network","nhl net"],"mlb net":["mlb network","mlb net"],"mlb network":["mlb network","mlb net"],"tnt":["tnt"],"tbs":["tbs"],"trutv":["trutv","tru tv"],"usa net":["usa network","usa net"],"usa network":["usa network","usa net"],"cbssn":["cbs sports network","cbssn","cbs sports net"],"cbs sports network":["cbs sports network","cbssn","cbs sports net"],"btn":["big ten network","btn","big ten"],"big ten network":["big ten network","btn","big ten"],"secn":["sec network","secn"],"sec network":["sec network","secn"],"accn":["acc network","accn"],"acc network":["acc network","accn"],"golf":["golf channel","golf"],"golf channel":["golf channel","golf"],"tennis channel":["tennis channel"],"fox deportes":["fox deportes"],"tudn":["tudn"],"univision":["univision"],"telemundo":["telemundo"],"universo":["universo"],"peacock":["peacock"],"prime video":["prime video","amazon prime"],"paramount plus":["paramount plus","paramount"],"apple tv":["apple tv","mls season pass"],"netflix":["netflix"],"bein sports":["bein sports","bein"],"max":["max","hbo max"],"sky sports":["sky sports"],"sky sports main event":["sky sports main event","sky sports 1"],"sky sports football":["sky sports football"],"sky sports premier league":["sky sports premier league","sky sports prem"],"sky sports arena":["sky sports arena"],"sky sports racing":["sky sports racing"],"sky sports f1":["sky sports f1","sky sports formula 1"],"sky sports cricket":["sky sports cricket"],"sky sports golf":["sky sports golf"],"sky sports tennis":["sky sports tennis"],"tnt sports":["tnt sports"],"tnt sports 1":["tnt sports 1"],"tnt sports 2":["tnt sports 2"],"dazn":["dazn"],"itv":["itv1","itv"],"itv4":["itv4"],"bbc":["bbc one","bbc two","bbc"],"bbc iplayer":["bbc iplayer","bbc one","bbc two"],"tsn":["tsn"],"sportsnet":["sportsnet"],"sportsnet one":["sportsnet one"],"ctv":["ctv"],"cbc":["cbc"],"fox sports australia":["fox sports","foxsports"],"kayo":["kayo"],"stan sport":["stan sport"],"seven":["channel 7","seven network","7mate"],"nine":["channel 9","nine network","9gem"],"optus sport":["optus sport"],"bein sports 1":["bein sports 1","bein 1"],"bein sports 2":["bein sports 2","bein 2"],"bein sports 3":["bein sports 3","bein 3"]};
 const teamNames = {
  'guadalajara':['chivas','chivas guadalajara','cd guadalajara'],
  'monterrey':['rayados','cf monterrey'],
  'unam':['pumas','pumas unam'], 'club america':['america','aguilas'],
  'tottenham hotspur':['tottenham','spurs'], 'wolverhampton wanderers':['wolves'],
  'paris saint germain':['psg'], 'manchester united':['man utd','man united'],
  'manchester city':['man city'], 'internazionale':['inter milan','inter'],
  'bayern munich':['bayern munchen','bayern'], 'athletic club':['athletic bilbao']
 };
 const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
  .toLowerCase().replace(/\+/g,' plus ').replace(/@/g,' at ').replace(/[^a-z0-9]+/g,' ').trim();
 const aliases = team => {
  const base=[team.name,team.short,team.nickname,team.abbr].map(normalize).filter(value=>value.length>=3);
  return [...new Set(base.concat(base.flatMap(name=>[...(window.SportsTeamAliases?.[name]||[]),...(teamNames[name]||[])])))];
 };
 const mentioned = (text,team) => aliases(team).some(value=>(' '+normalize(text)+' ').includes(' '+value+' '));
 const guideText = entry => [entry.name,entry.subtitle,entry.description].filter(Boolean).join(' ');
 const networkNames = network => {
  const key=normalize(network);
  return networks[key] || [key];
 };
 const channelText = text => normalize(text).replace(/([a-z])([0-9])/g,'$1 $2').replace(/([0-9])([a-z])/g,'$1 $2');
 const networkMatches = (channel,network) => {
  const haystack=' '+channelText(channel.name)+' ';
  return networkNames(network).some(name=>{
   const needle=channelText(name);
   if(needle==='espn' && / espn (?:[2-9]|deportes|u|news|plus) /.test(haystack))return false;
   return haystack.includes(' '+needle+' ') ||
    /^(tsn|sportsnet|bein sports)$/.test(needle) && new RegExp(' '+needle+' [1-9] ').test(haystack);
  });
 };
 return {normalize,aliases,mentioned,guideText,networkNames,channelText,networkMatches};
})();
