import test from 'node:test';
import assert from 'node:assert/strict';
import {trackingCredentials,withTrackingCredential,mergeTrackingCredentials,accountCredentialRows} from '../src/lib/trackingCredentials.ts';

test('tracking OAuth uses its own feature while preserving Friend Code setup and other services',()=>{
 const blob={version:3,features:{tiktaktv_shared_setup:{document:{type:'string',value:'complete setup'}},future:{untouched:true}}};
 const trakt=withTrackingCredential(blob,'trakt',{access_token:'trakt-token',refresh_token:'renewal',enabled:true,custom:'keep'});
 const both=withTrackingCredential(trakt,'anilist',{access_token:'anilist-token'});
 assert.deepEqual(both.features.tiktaktv_shared_setup,blob.features.tiktaktv_shared_setup);
 assert.deepEqual(both.features.future,blob.features.future);
 assert.equal(trackingCredentials(both).find(row=>row.provider==='tracking:trakt').credentialJson.custom,'keep');
 assert.equal(trackingCredentials(both).find(row=>row.provider==='tracking:anilist').credentialJson.access_token,'anilist-token');
 assert.equal(trackingCredentials(blob).length,0,'the input must not be mutated');
});

test('metadata writes never submit unsupported tracking provider rows',()=>{
 const official=[{provider:'tmdb',credentialJson:{api_key:'tmdb-key'}},{provider:'debrid:torbox',credentialJson:{api_key:'torbox-key'}}];
 const legacy=official.concat({provider:'tracking:trakt',credentialJson:{access_token:'old-token'}});
 const disconnected=withTrackingCredential({version:3,features:{}},'trakt',{});
 const rows=mergeTrackingCredentials(legacy,disconnected);
 assert.deepEqual(rows.find(row=>row.provider==='tracking:trakt').credentialJson,{});
 assert.deepEqual(accountCredentialRows(rows),official);
});

test('a disconnect leaves other tracker connections intact and refuses an unknown provider',()=>{
 let blob={version:3,features:{}};
 blob=withTrackingCredential(blob,'trakt',{access_token:'token'});
 blob=withTrackingCredential(blob,'simkl',{access_token:'simkl-token'});
 blob=withTrackingCredential(blob,'trakt',{});
 assert.equal(trackingCredentials(blob).find(row=>row.provider==='tracking:simkl').credentialJson.access_token,'simkl-token');
 assert.throws(()=>withTrackingCredential(blob,'invented',{}),/Unknown tracking/);
});
