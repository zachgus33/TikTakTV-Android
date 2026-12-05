import test from 'node:test';
import assert from 'node:assert/strict';
import {validIptvMessage} from '../src/lib/iptvBridge.ts';
const origin='https://tiktaktv.me',nonce='fdc236c9-5148-4193-8d11-1cdff68c56eb';
test('a legitimate iframe message works despite WebKit WindowProxy identity differences',()=>{
 assert.equal(validIptvMessage({origin,data:{bridge:nonce,type:'tiktaktv:setup-changed'},source:{}},origin,nonce),true);
});
test('another origin, an old iframe instance and unbound messages cannot change setup',()=>{
 for(const event of [{origin:'https://another.invalid',data:{bridge:nonce}},{origin,data:{bridge:'old-frame'}},{origin,data:{}},{origin,data:null}])assert.equal(validIptvMessage(event,origin,nonce),false);
 assert.equal(validIptvMessage({origin,data:{bridge:''}},origin,''),false);
});
