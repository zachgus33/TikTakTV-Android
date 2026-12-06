const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const {chromium, firefox, webkit} = require('playwright');

// Exercise the production transport: HTTPS page -> same-origin relay -> HTTP
// provider without CORS. Browser routing alone cannot test this server path.
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const stop = server => new Promise(resolve => {server.closeAllConnections?.();server.close(resolve);});
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiktaktv-live-playback-'));
  let provider, proxy, backend;
  const browsers = [];
  try {
    const generated = spawnSync('ffmpeg', ['-hide_banner','-loglevel','error','-y',
      '-f','lavfi','-i','color=c=navy:s=320x180:r=24',
      '-f','lavfi','-i','sine=frequency=440:sample_rate=48000',
      '-t','30','-c:v','libx264','-pix_fmt','yuv420p','-g','48','-c:a','aac',
      '-hls_time','2','-hls_list_size','0','-hls_segment_filename',path.join(dir,'segment-%03d.ts'),path.join(dir,'stream.m3u8')]);
    assert.equal(generated.status, 0, 'FFmpeg must generate the H.264/AAC HLS fixture');
    const certificate = spawnSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes',
      '-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem'),'-days','1','-subj','/CN=127.0.0.1']);
    assert.equal(certificate.status, 0, 'OpenSSL must generate a local test certificate');
    provider = http.createServer((request,response) => {
      const filename = path.basename(new URL(request.url,'http://fixture').pathname);
      if (!/^(stream\.m3u8|segment-\d+\.ts)$/.test(filename)) return response.writeHead(404).end();
      const bytes = fs.readFileSync(path.join(dir,filename));
      // Intentionally no Access-Control-Allow-Origin.
      response.writeHead(200, {'Content-Type':filename.endsWith('.m3u8')?'application/vnd.apple.mpegurl':'video/mp2t','Content-Length':bytes.length});
      response.end(request.method==='HEAD'?undefined:bytes);
    });
    await listen(provider);
    const providerUrl = 'http://127.0.0.1:'+provider.address().port;
    const reservation = http.createServer();await listen(reservation);
    const backendPort = reservation.address().port;await stop(reservation);
    proxy = https.createServer({key:fs.readFileSync(path.join(dir,'key.pem')),cert:fs.readFileSync(path.join(dir,'cert.pem'))}, (request,response) => {
      const upstream=http.request({hostname:'127.0.0.1',port:backendPort,path:request.url,method:request.method,headers:request.headers}, result=>{
        response.writeHead(result.statusCode,result.headers);result.pipe(response);
      });
      upstream.on('error',()=>{if(!response.headersSent)response.writeHead(502);response.end();});
      response.on('close',()=>upstream.destroy());request.pipe(upstream);
    });
    await listen(proxy);
    const origin = 'https://127.0.0.1:'+proxy.address().port;
    backend = spawn(process.execPath, [path.resolve(__dirname,'../../server/dev.mjs')], {
      env:{...process.env,PORT:String(backendPort),TIKTAKTV_ORIGIN:origin,TIKTAKTV_ALLOW_PRIVATE_MEDIA:'1'},stdio:'ignore'
    });
    for(let attempt=0;attempt<100;attempt++) {
      try {if((await fetch('http://127.0.0.1:'+backendPort)).ok)break;}catch{}
      if(attempt===99)throw Error('Test backend did not start.');
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    for(const [engine,name] of [[chromium,'Chromium'],[firefox,'Firefox'],...(process.env.TIKTAKTV_TEST_WEBKIT==='1'?[[webkit,'WebKit']]:[])]) {
      const browser = await engine.launch(name==='WebKit'&&process.env.TIKTAKTV_WEBKIT_EXECUTABLE?{executablePath:process.env.TIKTAKTV_WEBKIT_EXECUTABLE}:{});browsers.push(browser);
      const context = await browser.newContext({ignoreHTTPSErrors:true,serviceWorkers:'block'});
      const direct=[], errors=[];
      await context.route('**/*',route=>{
        const url=route.request().url();
        if(url.startsWith(providerUrl)){direct.push(url);return route.abort();}
        if(!url.startsWith(origin))return route.abort();
        return route.continue();
      });
      const page = await context.newPage();page.on('pageerror',error=>errors.push(error.message));
      const college={id:'college-fixture',name:'College Blue at College Red',date:new Date(Date.now()-1800000).toISOString(),competitions:[{status:{type:{state:'in',shortDetail:'Live'}},broadcasts:[{names:['ESPN']}],competitors:[
        {team:{id:'blue',displayName:'College Blue',logo:'https://art.fixture.invalid/blue.svg'}},
        {team:{id:'red',displayName:'College Red',logo:'https://art.fixture.invalid/red.svg'}}]}]};
      const otherCollegeGames=Array.from({length:64},(_,index)=>({...college,id:'other-college-'+index,name:'College game '+index,date:new Date(Date.now()-3600000).toISOString()}));
      await page.route('https://site.api.espn.com/**',route=>route.fulfill({json:{events:route.request().url().includes('/football/college-football/')?[...otherCollegeGames,college]:[]}}));
      await page.route('https://art.fixture.invalid/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="blue"/></svg>'}));
      await page.goto(origin+'/iptv/index.html#settings');
      const playlist='#EXTM3U\n'+Array.from({length:4},(_,i)=>'#EXTINF:-1 tvg-id="sports.'+i+'" group-title="Sports",Fixture Sports '+(i+1)+'\n'+providerUrl+'/stream.m3u8?channel='+i+'\n').join('');
      await page.locator('#playlist').setInputFiles({name:'sports.m3u',mimeType:'audio/x-mpegurl',buffer:Buffer.from(playlist)});
      await page.waitForFunction(()=>channels.length===4);
      await page.evaluate(()=>location.hash='live');
      await page.getByRole('button',{name:'Fixture Sports 1',exact:true}).click();
      await page.waitForFunction(()=>document.querySelector('#video').currentTime>0);
      assert.ok((await page.locator('#video').getAttribute('src')).startsWith('blob:') || (await page.locator('#video').getAttribute('src')).startsWith(origin));
      await page.evaluate(()=>{programs=new Map([['sports.0',[{name:'Live: College Football',start:Date.now()-1800000,end:Date.now()+3600000}]]]);window.dispatchEvent(new Event('guideupdated'));});
      await page.getByRole('button',{name:'Add to Multiview',exact:true}).click();
      await page.waitForFunction(()=>location.hash==='#multiview'&&document.querySelector('#multiviewPanes video')?.currentTime>0);
      assert.equal(await page.locator('#multiviewPanes article').count(),1,'the current channel must be added to a pane');
      assert.equal(await page.locator('#multiviewPanes summary').first().textContent(),'Fixture Sports 1');
      await page.locator('#multiviewPanes summary').first().click();
      await page.locator('#multiviewPanes').getByRole('button',{name:'Show more events',exact:true}).click();
      await page.locator('#multiviewPanes').getByRole('button',{name:'College Blue at College Red',exact:true}).waitFor();
      await page.locator('#multiviewPanes').getByRole('button',{name:'College Football',exact:true}).waitFor();
      await page.evaluate(()=>location.hash='live');
      await page.getByRole('button',{name:'Fixture Sports 1',exact:true}).click();
      await page.getByRole('button',{name:'Add to Multiview',exact:true}).click();
      assert.equal(await page.locator('#multiviewPanes article').count(),1,'adding the same channel must reuse its existing pane');
      await page.locator('#multiviewPanes').getByRole('button',{name:'Remove screen',exact:true}).click();
      for(let i=0;i<4;i++) {
        await page.locator('#addPane').click();
        const pane=page.locator('#multiviewPanes article').nth(i);
        await pane.getByRole('button',{name:'Channels',exact:true}).click();
        await pane.getByLabel('Multiview channel',{exact:true}).selectOption(String(i));
      }
      await page.waitForFunction(()=>[...document.querySelectorAll('#multiviewPanes video')].length===4&&[...document.querySelectorAll('#multiviewPanes video')].every(video=>video.currentTime>0&&!video.paused));
      assert.equal(await page.locator('#multiviewLayout').inputValue(),'grid');
      assert.equal(await page.locator('#video').evaluate(video=>video.paused&&!video.getAttribute('src')),true,'hidden preview must release its stream');
      assert.equal(await page.locator('#multiviewPanes video').evaluateAll(videos=>videos.filter(video=>!video.muted).length),1);
      await page.locator('#multiviewPanes article').first().getByRole('button',{name:'Listen',exact:true}).click();
      assert.equal(await page.locator('#multiviewPanes video').first().evaluate(video=>video.muted),false);
      assert.equal(await page.locator('#multiviewPanes video').evaluateAll(videos=>videos.filter(video=>!video.muted).length),1);
      await page.evaluate(()=>location.hash='live');
      await page.waitForFunction(()=>[...document.querySelectorAll('#multiviewPanes video')].every(video=>video.paused&&!video.getAttribute('src')));
      await page.evaluate(()=>location.hash='multiview');
      await page.waitForFunction(()=>[...document.querySelectorAll('#multiviewPanes video')].every(video=>video.currentTime>0&&!video.paused));
      assert.deepEqual(direct,[],'HTTP provider media must never be fetched by the HTTPS browser');
      assert.deepEqual(errors,[]);
      await context.close();console.log('PASS '+name+': current-channel handoff without duplicates, NCAA schedule and guide fallback, event pagination, HTTPS Live TV, four playing panes, one audio selection and navigation restore.');
    }
  } finally {
    for(const browser of browsers)await browser.close();
    backend?.kill();
    if(proxy)await stop(proxy);if(provider)await stop(provider);
    fs.rmSync(dir,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
