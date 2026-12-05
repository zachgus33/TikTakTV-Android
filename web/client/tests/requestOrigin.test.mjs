import test from 'node:test';
import assert from 'node:assert/strict';
import {requestOrigin} from '../../server/origin.mjs';

test('preview requests use the actual loopback alias so legitimate API posts work',()=>{
  for(const host of ['localhost:8000','127.0.0.1:8000','[::1]:8000'])assert.equal(requestOrigin(host,8000),'http://'+host);
});
test('preview refuses untrusted hosts and ports',()=>{
  for(const host of ['evil.invalid:8000','localhost:9999','localhost:8000@evil.invalid','localhost:8000/path','localhost:8000#fragment'])assert.throws(()=>requestOrigin(host,8000));
});
test('production API checks use the configured HTTPS origin behind the proxy',()=>{
  assert.equal(requestOrigin('127.0.0.1:8000',8000,'https://tiktaktv.me'),'https://tiktaktv.me');
});
