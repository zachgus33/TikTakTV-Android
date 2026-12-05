import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { mediaGateway } from '../../server/media.mjs';
import { publicMediaAddress } from '../../server/media-fetch.mjs';

test('public media connections refuse internal and encoded private addresses', () => {
  for (const ip of ['127.0.0.1','10.0.0.1','192.168.1.1','172.31.1.1','169.254.169.254','100.64.1.1',
    '::1','::ffff:7f00:1','fd00::1','fe80::1','64:ff9b::a00:1']) assert.equal(publicMediaAddress(ip), false, ip);
  for (const ip of ['8.8.8.8','1.1.1.1','2606:4700:4700::1111']) assert.equal(publicMediaAddress(ip), true, ip);
});
test('media relay preserves ranges, decoded guides, HLS children and redirect credential boundaries', async () => {
  const previous = process.env.TIKTAKTV_ALLOW_PRIVATE_MEDIA;
  process.env.TIKTAKTV_ALLOW_PRIVATE_MEDIA = '1';
  const bytes = Buffer.from('abcdefghijklmnopqrstuvwxyz'.repeat(20));
  let credentials;
  const destination = createServer((req,res) => {
    credentials = { authorization: req.headers.authorization, cookie: req.headers.cookie };
    res.end('redirected');
  });
  await new Promise(resolve => destination.listen(0,'127.0.0.1',resolve));
  const source = createServer((req,res) => {
    if (req.url === '/redirect') { res.writeHead(302,{ Location: 'http://127.0.0.1:' + destination.address().port + '/end' }).end();return; }
    if (req.url === '/guide.xml.gz') {
      const body = gzipSync('<tv><channel id="sports"/></tv>');
      res.writeHead(200,{'Content-Type':'application/xml','Content-Encoding':'gzip','Content-Length':body.length}).end(body);return;
    }
    if (req.url === '/master.m3u8') { res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'}).end('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\nsegment.ts\n');return; }
    if (req.url === '/external.m3u8') { res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'}).end('#EXTM3U\n#EXTINF:4,\nhttp://127.0.0.1:'+destination.address().port+'/segment.ts\n');return; }
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    const from = range ? Number(range[1]) : 0;
    const end = range && range[2] ? Number(range[2]) : bytes.length - 1;
    res.writeHead(range?206:200,{'Content-Type':'video/mp4','Accept-Ranges':'bytes','Content-Length':end-from+1,
      ...(range ? { 'Content-Range': `bytes ${from}-${end}/${bytes.length}` } : {})});
    res.end(req.method === 'HEAD' ? undefined : bytes.subarray(from,end+1));
  });
  await new Promise(resolve => source.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:8000';
  const register = async (path,headers) => {
    const reply = await mediaGateway(new Request(origin + '/api/media/register',{method:'POST',
      headers:{origin,'Content-Type':'application/json'},body:JSON.stringify({url:'http://127.0.0.1:'+source.address().port+path,headers})}));
    assert.equal(reply.status,200);return (await reply.json()).url;
  };
  try {
    const movie = await register('/movie.mp4');
    assert.equal(await register('/movie.mp4'), movie, 'repeated playlists reuse capabilities instead of exhausting the relay');
    assert.notEqual(await register('/movie.mp4', { Authorization: 'Bearer another-account' }), movie);
    const response = await mediaGateway(new Request(origin+movie,{headers:{Range:'bytes=10-99'}}));
    assert.equal(response.status,206);assert.deepEqual(Buffer.from(await response.arrayBuffer()),bytes.subarray(10,100));
    assert.equal(response.headers.get('content-range'),`bytes 10-99/${bytes.length}`);
    const guide = await mediaGateway(new Request(origin+await register('/guide.xml.gz')));
    assert.equal(guide.headers.get('x-content-decoded'),'gzip');assert.equal(guide.headers.has('content-length'),false);
    assert.equal(await guide.text(),'<tv><channel id="sports"/></tv>');
    const playlist = await (await mediaGateway(new Request(origin+await register('/master.m3u8')))).text();
    assert.match(playlist, /URI="\/api\/media\/[a-f0-9]+\/stream.bin"/);
    const segment = playlist.split('\n').find(line=>line.startsWith('/api/media/'));
    assert.deepEqual(Buffer.from(await (await mediaGateway(new Request(origin+segment))).arrayBuffer()),bytes);
    const sourcePath = (await register('/master.m3u8')).replace(/\/stream\.[^/]+$/, '/source');
    const original = await mediaGateway(new Request(origin+sourcePath));
    assert.equal(original.headers.get('content-location'),'http://127.0.0.1:'+source.address().port+'/master.m3u8');
    assert.equal(await original.text(),'#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:4,\nsegment.ts\n',
      'saved provider playlists must not contain expiring media capabilities');
    const redirect = await mediaGateway(new Request(origin+await register('/redirect',{Authorization:'Bearer explicit',Cookie:'explicit=cookie'})));
    assert.equal(await redirect.text(),'redirected');
    assert.deepEqual(credentials,{authorization:undefined,cookie:undefined});
    const external = await (await mediaGateway(new Request(origin+await register('/external.m3u8',
      { Authorization: 'Bearer explicit', Cookie: 'explicit=cookie' })))).text();
    const externalSegment = external.split('\n').find(line=>line.startsWith('/api/media/'));
    assert.equal(await (await mediaGateway(new Request(origin+externalSegment))).text(), 'redirected');
    assert.deepEqual(credentials,{authorization:undefined,cookie:undefined}, 'cross-host HLS segments must not inherit credentials');
  } finally {
    source.closeAllConnections();destination.closeAllConnections();source.close();destination.close();
    if (previous === undefined) delete process.env.TIKTAKTV_ALLOW_PRIVATE_MEDIA;else process.env.TIKTAKTV_ALLOW_PRIVATE_MEDIA=previous;
  }
});
