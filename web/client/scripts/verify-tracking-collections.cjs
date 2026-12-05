const {runFixture,setMediaFile,setFixtureMeta,setProgressFailure,setSetupFailure}=require('./verify-shared-setup.cjs');
const {spawnSync}=require('node:child_process');const path=require('node:path');const assert=require('node:assert/strict');
const {devices}=require('playwright');
runFixture(async({chrome,fox,safari,context,login,store,manifest,artifacts,importCode})=>{
 const media=path.join(artifacts,'tracking-movie.mp4');
 const made=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=navy:s=320x180:r=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','20','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',media]);
 if(made.status!==0)throw new Error('FFmpeg must be installed to generate the playback fixture.');setMediaFile(media);
 manifest.catalogs=[{id:'fixture-movies',type:'movie',name:'Fixture movies'}];manifest.resources=['catalog','meta','stream'];
 setFixtureMeta({id:'tt1160419',type:'movie',name:'Tracking fixture movie',description:'Controlled playback test',poster:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="120" height="180"%3E%3Crect width="120" height="180" fill="navy"/%3E%3C/svg%3E'});
 const mkv=path.join(artifacts,'tracking-movie.mkv');
 assert.equal(spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',media,'-c','copy',mkv]).status,0);
 for(const [browser,name,phone] of [[chrome,'Chromium'],[fox,'Firefox'],...(safari?[[safari,'WebKit'],[safari,'WebKit iPhone',true]]:[]),[chrome,'Chromium iPhone UA',true]]){
  if(process.env.TIKTAKTV_TEST_BROWSER && process.env.TIKTAKTV_TEST_BROWSER!==name)continue;
  const owner='tracking-'+name;const data=store(owner);data.addons=[{url:'https://addon.fixture.invalid/manifest.json',enabled:true,sort_order:0}];
  setMediaFile(phone?mkv:media,phone?'mkv':'mp4');
  const c=await context(browser,owner,phone?devices['iPhone 13']:{});const errors=[];const scrobbles=[];
  if(phone)await c.addInitScript(()=>{Object.defineProperty(window,'AudioDecoder',{configurable:true,value:undefined});});
  await c.route('**/api/integrations',async r=>{
   const input=r.request().postDataJSON();
   if(input.action==='config')return r.fulfill({json:{trakt:{ready:true},simkl:{ready:true},anilist:{ready:true},mdblist:{ready:false},wetrakr:{ready:false},publicmetadb:{ready:true}}});
   if(input.path==='/users/settings')return r.fulfill({json:{data:{user:{username:'Fixture watcher'}}}});
   if(input.path?.startsWith('/scrobble/')){scrobbles.push({path:input.path,body:input.body});return r.fulfill({json:{data:{action:input.path.split('/').at(-1)}}});}
   return r.fulfill({json:{data:[]}});
  });
  const p=await login(c);p.on('pageerror',error=>errors.push(error.message));const nav=p.locator(phone?'.bottom-nav':'.rail');
  const category=async label=>{
   const back=p.getByRole('button',{name:'Back to settings',exact:true});
   if(phone&&await back.isVisible())await back.click();
   await p.getByRole('button',{name:phone?new RegExp('^'+label):label,exact:!phone}).click();
  };
  const navigate=async label=>{
   const back=p.getByRole('button',{name:'Back to settings',exact:true});
   if(phone&&await back.isVisible())await back.click();
   await nav.getByRole('button',{name:label,exact:true}).click();
  };
  await navigate('Settings');await category('Content & discovery');
  const manager=p.getByRole('region',{name:'Manage collections'});
  const collection={id:'test-collection',title:'Imported collection',focusGlow:true,pinToTop:true,folders:[{id:'first-folder',title:'Movies',sources:[{provider:'addon',addonId:manifest.id,type:'movie',catalogId:'fixture-movies',future:'keep'}],catalogSources:[]}]};
  await manager.getByLabel('Or paste collection JSON').fill(JSON.stringify([collection]));await manager.getByRole('button',{name:'Review import',exact:true}).click();await manager.getByRole('button',{name:'Import collections',exact:true}).click();await manager.getByText('Collections saved to your account.',{exact:true}).waitFor();
  assert.equal(data.collections[0].focusGlow,true);assert.equal(data.collections[0].folders[0].sources[0].future,'keep');
  if(name==='Chromium')await p.screenshot({path:path.join(artifacts,'collections-settings.png')});
  await manager.getByRole('button',{name:'Delete Imported collection',exact:true}).click();await manager.getByText('No collections yet.',{exact:false}).waitFor();assert.equal(data.collections.length,0);
  await category('Integrations');const trakt=p.getByRole('article',{name:'Trakt account',exact:true});
  await trakt.getByRole('button',{name:'Connect Trakt',exact:true}).waitFor();
  const mdblist=p.getByRole('article',{name:'MDBList account',exact:true});
  await mdblist.getByText('Connect MDBList with your API key below.',{exact:true}).waitFor();
  assert.equal(await mdblist.getByRole('button',{name:'Connect MDBList',exact:true}).count(),0);
  assert.equal(await mdblist.getByLabel('API key',{exact:true}).isVisible(),true);
  assert.equal(await p.getByRole('article',{name:'WeTrakr account',exact:true}).getByRole('button',{name:'Connect WeTrakr',exact:true}).count(),0);
  await trakt.getByText('Use your own app or access token',{exact:true}).click();await trakt.getByLabel('Access token',{exact:true}).fill('fixture-access-token');
  setSetupFailure(true);
  const failedSave=p.waitForResponse(response=>response.url().includes('sync_push_profile_settings_blob')&&response.status()===503);
  await trakt.getByRole('button',{name:'Verify & connect',exact:true}).click();
  await failedSave;
  await trakt.getByRole('button',{name:'Retry saving connection',exact:true}).waitFor();
  setSetupFailure(false);await trakt.getByRole('button',{name:'Retry saving connection',exact:true}).click();
  await trakt.getByText('Scrobbling is on automatically while Trakt is connected.',{exact:true}).waitFor();
  assert.equal(JSON.parse(data.blobs['1:tv'].features.tiktaktv_tracking.connections.value).trakt.enabled,true);
  assert.equal(data.credentials.some(row=>row.provider.startsWith('tracking:')),false);
  assert.deepEqual(JSON.parse(data.blobs['1:tv'].features.tiktaktv_shared_setup.document.value).setup.collections,[]);
  await navigate('Friend Code');
  await p.locator('iframe').waitFor({state:'visible'});
  const setupSaved=p.waitForResponse(response=>response.url().includes('sync_push_profile_settings_blob')&&response.request().postData()?.includes('fixture-torbox-key'));
  setupSaved.catch(()=>{});
  await importCode(p,{torbox:{apiKey:'fixture-torbox-key'}});
  assert.equal((await setupSaved).ok(),true);
  await p.getByText('Setup synced with your account.',{exact:false}).waitFor();
  assert.equal(JSON.parse(data.blobs['1:tv'].features.tiktaktv_shared_setup.document.value).setup.torbox.apiKey,'fixture-torbox-key');
  assert.equal(JSON.parse(data.blobs['1:tv'].features.tiktaktv_tracking.connections.value).trakt.access_token,'fixture-access-token','Friend Code writes must retain the tracking account');
  // The real account backend rejects invented credential provider IDs. Reload
  // proves OAuth was saved under the supported profile-settings RPC instead.
  await p.reload();await p.locator('#boot-splash').waitFor({state:'hidden'});
  await navigate('Settings');await category('Integrations');
  await p.getByRole('article',{name:'Trakt account',exact:true}).getByRole('button',{name:'Disconnect',exact:true}).waitFor();
  await navigate('Home');await p.getByRole('button',{name:'Open Tracking fixture movie',exact:true}).first().click();await p.getByRole('button',{name:'Play',exact:true}).click();
  setProgressFailure(true);await p.getByRole('button',{name:/Tracking fixture stream/}).click();
  await p.waitForFunction(()=>document.querySelector('video')?.currentTime>0);
  await new Promise((resolve,reject)=>{const started=Date.now();const poll=()=>{if(scrobbles.some(row=>row.path==='/scrobble/start'))return resolve();if(Date.now()-started>3000)return reject(new Error('Trakt start was delayed or gated by a failed progress save.'));setTimeout(poll,50);};poll();});
  await p.keyboard.press('Space');await new Promise(resolve=>setTimeout(resolve,300));assert.equal(scrobbles.at(-1).path,'/scrobble/pause');
  const before=scrobbles.filter(row=>row.path==='/scrobble/start').length;await p.keyboard.press('Space');await new Promise(resolve=>setTimeout(resolve,500));assert.equal(scrobbles.filter(row=>row.path==='/scrobble/start').length,before+1);
  setProgressFailure(false);assert.deepEqual(errors,[]);await c.close();console.log('PASS '+name+': collection import/delete; supported tracker storage; failed-save retry; Friend Code import preserves login; login survives reload; automatic start/pause/resume despite failed progress saves.');
 }
}).catch(error=>{console.error(error);process.exitCode=1;});
