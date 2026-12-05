const {runFixture,setMediaFile,setFixtureMeta,setProgressFailure}=require('./verify-shared-setup.cjs');
const {spawnSync}=require('node:child_process');const path=require('node:path');const assert=require('node:assert/strict');
runFixture(async({chrome,fox,safari,context,login,store,manifest,artifacts})=>{
 const media=path.join(artifacts,'tracking-movie.mp4');
 const made=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=navy:s=320x180:r=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','20','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',media]);
 if(made.status!==0)throw new Error('FFmpeg must be installed to generate the playback fixture.');setMediaFile(media);
 manifest.catalogs=[{id:'fixture-movies',type:'movie',name:'Fixture movies'}];manifest.resources=['catalog','meta','stream'];
 setFixtureMeta({id:'tt1160419',type:'movie',name:'Tracking fixture movie',description:'Controlled playback test',poster:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="120" height="180"%3E%3Crect width="120" height="180" fill="navy"/%3E%3C/svg%3E'});
 for(const [browser,name] of [[chrome,'Chromium'],[fox,'Firefox'],...(safari?[[safari,'WebKit']]:[])]){
  const owner='tracking-'+name;const data=store(owner);data.addons=[{url:'https://addon.fixture.invalid/manifest.json',enabled:true,sort_order:0}];
  const c=await context(browser,owner);const errors=[];const scrobbles=[];
  await c.route('**/api/integrations',async r=>{
   const input=r.request().postDataJSON();
   if(input.path==='/users/settings')return r.fulfill({json:{data:{user:{username:'Fixture watcher'}}}});
   if(input.path?.startsWith('/scrobble/')){scrobbles.push({path:input.path,body:input.body});return r.fulfill({json:{data:{action:input.path.split('/').at(-1)}}});}
   return r.fulfill({json:{data:[]}});
  });
  const p=await login(c);p.on('pageerror',error=>errors.push(error.message));const nav=p.locator('.rail');
  await nav.getByRole('button',{name:'Settings',exact:true}).click();await p.getByRole('button',{name:'Content & discovery',exact:true}).click();
  const manager=p.getByRole('region',{name:'Manage collections'});
  const collection={id:'test-collection',title:'Imported collection',focusGlow:true,pinToTop:true,folders:[{id:'first-folder',title:'Movies',sources:[{provider:'addon',addonId:manifest.id,type:'movie',catalogId:'fixture-movies',future:'keep'}],catalogSources:[]}]};
  await manager.getByLabel('Or paste collection JSON').fill(JSON.stringify([collection]));await manager.getByRole('button',{name:'Review import',exact:true}).click();await manager.getByRole('button',{name:'Import collections',exact:true}).click();await manager.getByText('Collections saved to your account.',{exact:true}).waitFor();
  assert.equal(data.collections[0].focusGlow,true);assert.equal(data.collections[0].folders[0].sources[0].future,'keep');
  if(name==='Chromium')await p.screenshot({path:path.join(artifacts,'collections-settings.png')});
  await manager.getByRole('button',{name:'Delete Imported collection',exact:true}).click();await manager.getByText('No collections yet.',{exact:false}).waitFor();assert.equal(data.collections.length,0);
  await p.getByRole('button',{name:'Integrations',exact:true}).click();const trakt=p.getByRole('article',{name:'Trakt account',exact:true});
  await trakt.getByText('Use your own app or access token',{exact:true}).click();await trakt.getByLabel('Access token',{exact:true}).fill('fixture-access-token');await trakt.getByRole('button',{name:'Verify & connect',exact:true}).click();await trakt.getByText('Scrobbling is on automatically while Trakt is connected.',{exact:true}).waitFor();
  assert.equal(data.credentials.find(row=>row.provider==='tracking:trakt').credential_json.enabled,true);
  await nav.getByRole('button',{name:'Home',exact:true}).click();await p.getByRole('button',{name:'Open Tracking fixture movie',exact:true}).first().click();await p.getByRole('button',{name:'Play',exact:true}).click();
  setProgressFailure(true);await p.getByRole('button',{name:/Tracking fixture stream/}).click();
  await p.waitForFunction(()=>document.querySelector('video')?.currentTime>0);
  await new Promise((resolve,reject)=>{const started=Date.now();const poll=()=>{if(scrobbles.some(row=>row.path==='/scrobble/start'))return resolve();if(Date.now()-started>3000)return reject(new Error('Trakt start was delayed or gated by a failed progress save.'));setTimeout(poll,50);};poll();});
  await p.keyboard.press('Space');await new Promise(resolve=>setTimeout(resolve,300));assert.equal(scrobbles.at(-1).path,'/scrobble/pause');
  const before=scrobbles.filter(row=>row.path==='/scrobble/start').length;await p.keyboard.press('Space');await new Promise(resolve=>setTimeout(resolve,500));assert.equal(scrobbles.filter(row=>row.path==='/scrobble/start').length,before+1);
  setProgressFailure(false);assert.deepEqual(errors,[]);await c.close();console.log('PASS '+name+': complete collection import/delete; automatic Trakt connection; immediate start despite progress-save failure; pause and rapid resume.');
 }
}).catch(error=>{console.error(error);process.exitCode=1;});
