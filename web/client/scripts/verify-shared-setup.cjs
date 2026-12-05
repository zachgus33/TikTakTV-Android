const http=require('node:http');
const {chromium,firefox,webkit,devices}=require('playwright');
const fs=require('node:fs');const path=require('node:path');
const artifacts=process.env.TIKTAKTV_BROWSER_ARTIFACTS || '/tmp/tiktaktv-shared-setup';fs.mkdirSync(artifacts,{recursive:true});const assert=require('node:assert/strict');
const base=process.env.TIKTAKTV_TEST_URL || 'http://127.0.0.1:8000', backend='https://account.fixture.invalid';
const manifest={id:'fixture.addon',name:'Configured AIO',version:'1.0.0',resources:['stream'],types:['movie'],catalogs:[]};
const state=new Map();let failWrites=false;let failProgressWrites=false;let providerUrl='';let mediaFile='';let mediaExtension='mp4';let fixtureMeta=null;let guideRequests=0;
const provider=http.createServer((request,response)=>{
 response.setHeader('Access-Control-Allow-Origin','*');
 const url=new URL(request.url,'http://fixture');
 if(url.pathname==='/playlist'){
  response.writeHead(302,{Location:'/lists/playlist.m3u8'}).end();return;
 }
 if(url.pathname==='/lists/playlist.m3u8'){
  response.writeHead(200,{'Content-Type':'application/x-mpegurl'}).end('#EXTM3U\n#EXTINF:-1 tvg-id="playlist.sports" group-title="Sports",Playlist Sports\nsports.m3u8\n');return;
 }
 if(mediaFile && url.pathname==='/movie.'+mediaExtension){
  const bytes=fs.readFileSync(mediaFile);const range=/bytes=(\d+)-(\d*)/.exec(request.headers.range||'');
  const start=range?Number(range[1]):0,end=range&&range[2]?Math.min(Number(range[2]),bytes.length-1):bytes.length-1;
  const headers={'Content-Type':mediaExtension==='mkv'?'video/x-matroska':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes'};
  if(range)headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length;
  response.writeHead(range?206:200,headers).end(request.method==='HEAD'?undefined:bytes.subarray(start,end+1));return;
 }
 if(url.pathname==='/xmltv.php'){
  guideRequests++;
  const stamp=value=>new Date(value).toISOString().replace(/[-:T]/g,'').slice(0,14)+' +0000';
  const xml='<tv><channel id="provider.sports"><display-name>Provider Sports</display-name></channel><programme start="'+stamp(Date.now()-3600000)+'" stop="'+stamp(Date.now()+3600000)+'" channel="provider.sports"><title>Fixture sports programme</title></programme></tv>';
  response.writeHead(200,{'Content-Type':'application/xml'}).end(xml);return;
 }
 const action=url.searchParams.get('action');
 response.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(action==='get_live_categories'?[{category_id:'sports',category_name:'Sports'}]:[{stream_id:123,name:'Provider Sports',epg_channel_id:'provider.sports',category_id:'sports'}]));
});
function store(owner){if(!state.has(owner))state.set(owner,{blobs:{},addons:[],credentials:[],collections:[]});return state.get(owner)}
async function context(browser,owner,options={}){const c=await browser.newContext({viewport:{width:1365,height:900},serviceWorkers:'block',...options});
// A provider with no browser access must still restore through the server.
await c.route(providerUrl+'/**',r=>r.abort('accessdenied'));
await c.route(backend+'/**',async r=>{const path=new URL(r.request().url()).pathname;const data=r.request().postDataJSON()||{};const s=store(owner);let value=[];
if(path.startsWith('/auth/'))value={access_token:'fixture-access-'+owner,refresh_token:'fixture-refresh-'+owner,user:{id:owner,email:owner+'@fixture.test'}};
else if(path.endsWith('sync_push_watch_progress')&&failProgressWrites)return r.fulfill({status:503,json:{message:'Progress fixture offline'}});
else if(path.endsWith('get_sync_owner'))value=owner;
else if(path.endsWith('sync_pull_profiles'))value=[{id:owner+'-1',user_id:owner,profile_index:1,name:'Main profile',avatar_color_hex:'#89b7ed'},{id:owner+'-2',user_id:owner,profile_index:2,name:'Second profile'}];
else if(path.endsWith('sync_pull_profile_settings_blob'))value=s.blobs[data.p_profile_id+':'+data.p_platform]?[{settings_json:s.blobs[data.p_profile_id+':'+data.p_platform]}]:[];
else if(path.endsWith('sync_push_profile_settings_blob')){if(failWrites && data.p_platform==='tv')return r.fulfill({status:503,json:{message:'Fixture offline'}});s.blobs[data.p_profile_id+':'+data.p_platform]=data.p_settings_json;value=null;}
else if(path.endsWith('sync_pull_provider_credentials'))value=s.credentials;
else if(path.endsWith('sync_push_provider_credentials')){
 if(data.p_credentials.some(row=>row.provider.startsWith('tracking:')))return r.fulfill({status:400,json:{message:'unsupported provider credential: tracking:trakt'}});
 s.credentials=data.p_credentials;value=null;
}
else if(path.endsWith('sync_pull_collections'))value=[{collections_json:s.collections}];
else if(path.endsWith('sync_push_collections')){s.collections=data.p_collections_json;value=null;}
else if(path.endsWith('sync_push_addons')){s.addons=data.p_addons;value=null;}
else if(path.includes('/rest/v1/addons'))value=s.addons;
else if(path.includes('delta_cursor'))value=null;
else if(path.includes('_delta'))return r.fulfill({status:404,json:{message:'No deltas in fixture'}});
await r.fulfill({json:value});});
if(owner==='bob')await c.addInitScript(()=>{
 const request=indexedDB.open('tiktaktv',1);request.onupgradeneeded=()=>request.result.createObjectStore('setup');
 request.onsuccess=()=>{const tx=request.result.transaction('setup','readwrite');tx.objectStore('setup').put({torbox:{apiKey:'another-accounts-private-key'}},'current');tx.oncomplete=()=>request.result.close();};
});
await c.route('https://addon.fixture.invalid/**',r=>{
 const path=new URL(r.request().url()).pathname;
 if(path.endsWith('manifest.json'))return r.fulfill({json:manifest});
 if(path.includes('/catalog/'))return r.fulfill({json:{metas:fixtureMeta?[fixtureMeta]:[]}});
 if(path.includes('/meta/'))return r.fulfill({json:{meta:fixtureMeta}});
 return r.fulfill({json:{streams:[{name:'Tracking fixture stream',url:providerUrl+'/movie.'+mediaExtension}]}});
});
// Skip-marker availability is unrelated to account/tracking tests. Keep the
// fixture independent of the public service's network/CORS availability.
await c.route('https://api.theintrodb.org/**',r=>r.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{}}));
return c;}
async function login(c){const p=await c.newPage();p.on('pageerror',e=>console.error('PAGEERROR',e.stack));await p.goto(base);
const check=p.locator('.check-row input');if(!await check.isChecked())await p.locator('.check-row').click();
await p.getByLabel('Backend URL').fill(backend);await p.getByLabel('Publishable key',{exact:true}).fill('fixture-publishable-key');await p.getByLabel('Email',{exact:true}).fill('test@fixture.test');await p.getByLabel('Password',{exact:true}).fill('fixture-password');
await p.getByRole('button',{name:'Sign in',exact:true}).click();await p.getByRole('button',{name:/Main profile/}).click();await p.locator('#boot-splash').waitFor({state:'hidden'});
await p.locator(p.viewportSize().width<760?'.bottom-nav':'.rail').getByRole('button',{name:'Friend Code',exact:true}).click();await p.locator('iframe').waitFor();
await p.getByText('Setup synced with your account.',{exact:false}).waitFor();return p;}
function doc(owner){return JSON.parse(store(owner).blobs['1:tv'].features.tiktaktv_shared_setup.document.value)}
function nativeWrite(owner,patch){const s=store(owner);const blob=s.blobs['1:tv']||{version:3,features:{}};const old=blob.features.tiktaktv_shared_setup?JSON.parse(blob.features.tiktaktv_shared_setup.document.value).setup:{};blob.features.tiktaktv_shared_setup={document:{type:'string',value:JSON.stringify({version:1,ownerId:owner,revision:'native-'+Date.now(),setup:{...old,...patch}})}};s.blobs['1:tv']=blob;}
async function importCode(p,setup){
 const f=p.frameLocator('iframe'),field=f.locator('#friendCode');
 const code='TTTV1.'+Buffer.from(JSON.stringify(setup)).toString('base64url');
 // Firefox needs a pointer focus when returning to a previously hidden frame.
 await field.click();await field.fill(code);
 assert.equal(await field.inputValue(),code,'Friend Code input must retain the complete pasted code');
 await f.locator('#previewCode').click();
 if(await f.locator('#applyCode').isHidden())throw new Error('Friend Code review failed: '+await f.locator('#codeStatus').textContent());
 await f.locator('#applyCode').click();
}
async function runFixture(check){await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));providerUrl='http://127.0.0.1:'+provider.address().port;const chrome=await chromium.launch(),fox=await firefox.launch();let safari;
try{if(process.env.TIKTAKTV_TEST_WEBKIT==='1')safari=await webkit.launch(process.env.TIKTAKTV_WEBKIT_EXECUTABLE?{executablePath:process.env.TIKTAKTV_WEBKIT_EXECUTABLE}:{});
await check({chrome,fox,safari,context,login,store,nativeWrite,doc,importCode,manifest,artifacts,providerUrl});
}finally{await chrome.close();await fox.close();await safari?.close();await new Promise(resolve=>provider.close(resolve));}}
async function verifySetup({chrome,fox,safari,providerUrl}){
const a=await context(chrome,'alice'),b=await context(fox,'alice'),other=await context(chrome,'bob');
store('alice').blobs['1:tv']={version:3,features:{player_settings:{keep:{type:'boolean',value:true}}}};
const p=await login(a);
const setup={addons:[{url:'https://addon.fixture.invalid/private-config/manifest.json',manifest,enabled:true,future:{full:'kept'}}],collections:[{id:'one',title:'Shared collection',folders:[],future:'kept'}],torbox:{apiKey:'shared-api-key',nativePreferences:{stream_max_results:{type:'int',value:10}}},liveTv:{channels:[{id:'sports.one',name:'Sports One',group:'Sports',url:'https://media.fixture.invalid/live/one.m3u8',logo:'https://art.fixture.invalid/sports.png'}],programs:[],guideUrl:'',favorites:[],calendar:[]}};
await importCode(p,setup);await p.waitForFunction(()=>document.querySelector('.setup-sync-status')?.textContent.includes('Setup synced with your account.'));await new Promise(r=>setTimeout(r,700));assert.equal(doc('alice').setup.torbox.apiKey,'shared-api-key');assert.equal(doc('alice').setup.addons[0].future.full,'kept');assert.equal(store('alice').blobs['1:tv'].features.player_settings.keep.value,true);
const q=await login(b);await q.frameLocator('iframe').locator('#torboxKey').waitFor({state:'attached'});assert.equal(await q.frameLocator('iframe').locator('#torboxKey').inputValue(),'shared-api-key');assert.ok(await q.frames()[1].evaluate(()=>exportSetup().liveTv.channels.some(c=>c.name==='Sports One')));
const z=await login(other);assert.equal(await z.frameLocator('iframe').locator('#torboxKey').inputValue(),'');
nativeWrite('alice',{torbox:{apiKey:'from-tv-key',nativePreferences:{stream_max_results:{type:'int',value:20}}}});await p.getByRole('button',{name:'Sync now',exact:true}).click();await p.frameLocator('iframe').locator('#torboxKey').waitFor({state:'attached'});await p.waitForFunction(()=>document.querySelector('iframe').contentWindow.document.getElementById('torboxKey').value==='from-tv-key');
nativeWrite('alice',{liveTv:{channels:[],hydrateFromSources:true,xtream:{server:providerUrl,user:'private-user',password:'private-pass',live:true,vod:false},guideUrl:'',favorites:[],calendar:[]}});
await p.getByRole('button',{name:'Sync now',exact:true}).click();
await p.waitForFunction(()=>document.querySelector('iframe').contentWindow.exportSetup().liveTv?.channels.some(row=>row.name==='Provider Sports'));
assert.equal(doc('alice').setup.liveTv.channels.length,0);
await p.waitForFunction(()=>document.querySelector('iframe').contentWindow.exportSetup().liveTv?.programs.some(([id,rows])=>rows.some(row=>row.name==='Fixture sports programme')));
const cachedGuideRequests=guideRequests;
// Imported codes may include cache timestamps without the actual cache. Reusing
// this source keeps its real local guide; a new browser still downloads its own.
const providerSetup={liveTv:{channels:[],programs:[],hydrateFromSources:true,xtream:{server:providerUrl+'/',user:'private-user',password:'private-pass',live:true,vod:true},guideUrl:'',guideSchema:2,guideUpdatedAt:Date.now(),favorites:[],calendar:[]}};
await importCode(p,providerSetup);
assert.ok(await p.frames()[1].evaluate(()=>exportSetup().liveTv.programs.length>0),'same provider import must preserve the downloaded guide');
await new Promise(r=>setTimeout(r,1200));
assert.equal(guideRequests,cachedGuideRequests,'a matching guide cache should not be downloaded again');
const portable=await p.frames()[1].evaluate(()=>exportSetup(true).liveTv);
assert.equal(portable.channels.length,0);assert.equal(portable.programs.length,0);assert.equal(portable.guideUpdatedAt,undefined);assert.equal(portable.guideSchema,undefined);
const fresh=await context(chrome,'fresh-guide'),freshPage=await login(fresh);
await importCode(freshPage,providerSetup);
await freshPage.waitForFunction(()=>document.querySelector('iframe').contentWindow.exportSetup().liveTv?.programs.some(([id,rows])=>rows.some(row=>row.name==='Fixture sports programme')));
assert.ok(guideRequests>cachedGuideRequests,'an empty guide cache must download despite imported timestamps');
await fresh.close();
nativeWrite('alice',{liveTv:{channels:[],hydrateFromSources:true,playlistUrl:providerUrl+'/playlist',guideUrl:'',favorites:[],calendar:[]}});
await p.getByRole('button',{name:'Sync now',exact:true}).click();
await p.waitForFunction(()=>document.querySelector('iframe').contentWindow.exportSetup().liveTv?.channels.some(row=>row.name==='Playlist Sports'));
assert.equal(await p.frames()[1].evaluate(()=>exportSetup().liveTv.channels.find(row=>row.name==='Playlist Sports').url),providerUrl+'/lists/sports.m3u8');
assert.equal(doc('alice').setup.liveTv.channels.length,0,'provider source setup must not save expiring relay URLs');
failWrites=true;await importCode(p,{torbox:{apiKey:'offline-key'}});await p.getByText('Account sync unavailable.',{exact:false}).waitFor();await p.reload();await p.locator('#boot-splash').waitFor({state:'hidden'});await p.locator(p.viewportSize().width<760?'.bottom-nav':'.rail').getByRole('button',{name:'Friend Code',exact:true}).click();await p.getByText('Account sync unavailable.',{exact:false}).waitFor();failWrites=false;await p.getByRole('button',{name:'Sync now',exact:true}).click();await p.getByText('Setup synced with your account.',{exact:false}).waitFor();assert.equal(doc('alice').setup.torbox.apiKey,'offline-key');
const phone=await context(chrome,'alice',devices['Pixel 7']);const mobile=await login(phone);assert.equal(await mobile.frameLocator('iframe').locator('#torboxKey').inputValue(),'offline-key');assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await mobile.screenshot({path:path.join(artifacts,'shared-account-phone.png')});await phone.close();
if(safari){const ios=await context(safari,'alice',devices['iPhone 13']);const page=await login(ios);assert.equal(await page.frameLocator('iframe').locator('#torboxKey').inputValue(),'offline-key');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(artifacts,'shared-account-webkit-phone.png')});await ios.close();console.log('PASS WebKit iPhone viewport: signed-in account restore, saved provider playlist and mobile layout.');}
for(const [browser,name] of [[chrome,'Chromium'],[fox,'Firefox'],...(safari?[[safari,'WebKit']]:[])]){
 const owner='native-torbox-'+name,account=store(owner);
 account.credentials=[{provider:'debrid:torbox',credential_json:{api_key:'native-account-key'}}];
 account.blobs['1:tv']={version:3,features:{debrid_settings:{stream_max_results:{type:'int',value:25},stream_preferences:{type:'string',value:'{"sort":"quality","future":true}'},torbox_api_key:{type:'string',value:'outdated-key'},premiumize_api_key:{type:'string',value:'not-shared'},real_debrid_api_key:{type:'string',value:'not-shared'}}}};
 const c=await context(browser,owner),page=await login(c),frame=page.frameLocator('iframe');
 assert.equal(await frame.locator('#torboxKey').inputValue(),'native-account-key');
 assert.equal(account.blobs['1:tv'].features.tiktaktv_shared_setup,undefined,'restoring native setup must not silently create a shared category');
 await frame.getByText('Create a Friend Code',{exact:true}).click();await frame.locator('#shareSections input[value=torbox]').check();await frame.locator('#createCode').click();
 const decode=async()=>JSON.parse(Buffer.from((await frame.locator('#friendCode').inputValue()).slice(6),'base64url').toString());
 let shared=await decode();assert.deepEqual(Object.keys(shared),['torbox']);assert.equal(shared.torbox.apiKey,'native-account-key');assert.equal(shared.torbox.nativePreferences.stream_max_results.value,25);assert.equal(shared.torbox.nativePreferences.stream_preferences.value,'{"sort":"quality","future":true}');assert.equal(shared.torbox.nativePreferences.premiumize_api_key,undefined);assert.equal(shared.torbox.nativePreferences.real_debrid_api_key,undefined);
 await frame.getByText('TorBox setup',{exact:true}).click();
 const saved=page.waitForResponse(response=>response.url().includes('sync_push_profile_settings_blob')&&response.request().postData()?.includes('replacement-key'));saved.catch(()=>{});
 await frame.locator('#torboxKey').fill('replacement-key');await frame.locator('#torboxKey').dispatchEvent('change');assert.equal((await saved).ok(),true);
 await frame.locator('#createCode').click();shared=await decode();assert.equal(shared.torbox.nativePreferences.torbox_api_key.value,'replacement-key');assert.equal(JSON.stringify(shared).includes('native-account-key'),false,'sharing an edited key must not include its previous value');
 await c.close();console.log('PASS '+name+': native account TorBox restore, complete selected preferences, unrelated credential exclusion and edited-key export.');
}
await p.screenshot({path:path.join(artifacts,'shared-account-desktop.png')});console.log('PASS Chromium -> independent Firefox account restore; native-format -> web restore; account isolation; mobile restore; provider-channel and guide rebuild; retained TV settings; failed save persists across reload and retries.');
await a.close();await b.close();await other.close();
}
if(require.main===module)runFixture(verifySetup).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={runFixture,setMediaFile:(value,extension='mp4')=>{mediaFile=value;mediaExtension=extension;},setFixtureMeta:value=>{fixtureMeta=value;},setProgressFailure:value=>{failProgressWrites=value;},setSetupFailure:value=>{failWrites=value;}};
