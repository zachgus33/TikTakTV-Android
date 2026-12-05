import test from 'node:test';
import assert from 'node:assert/strict';
import {withAccountTorbox} from '../src/lib/torboxAccountSetup.ts';
const credential=key=>[{provider:'debrid:torbox',credentialJson:{api_key:key}}];
test('native TorBox setup restores its key and complete preferences without another Friend Code',async()=>{
 const preferences={stream_max_results:{type:'int',value:25},stream_preferences:{type:'string',value:'{"future":"keep"}'},future:{type:'boolean',value:true},premiumize_api_key:{type:'string',value:'unrelated'},real_debrid_api_key:{type:'string',value:'unrelated'},torbox_api_key:{type:'string',value:'stale'}};
 const doc=await withAccountTorbox(null,{version:3,features:{debrid_settings:preferences}},credential('account-key'),'owner');
 assert.equal(doc.setup.torbox.apiKey,'account-key');
 assert.equal(doc.setup.torbox.nativePreferences.stream_preferences.value,'{"future":"keep"}');
 assert.equal(doc.setup.torbox.nativePreferences.future.value,true);
 assert.equal(doc.setup.torbox.nativePreferences.torbox_api_key.value,'account-key');
 assert.equal(doc.setup.torbox.nativePreferences.premiumize_api_key,undefined);
 assert.equal(doc.setup.torbox.nativePreferences.real_debrid_api_key,undefined);
 assert.equal(preferences.torbox_api_key.value,'stale','the account snapshot must not be mutated');
});
test('an explicit Friend Code category wins while an account with no TorBox key stays empty',async()=>{
 const doc={version:1,ownerId:'owner',revision:'shared',setup:{torbox:{apiKey:'new-shared-key',future:'keep'},collections:[]}};
 assert.equal(await withAccountTorbox(doc,{version:3,features:{}},credential('old-native-key'),'owner'),doc);
 assert.equal(await withAccountTorbox(null,{version:3,features:{}},[],'owner'),null);
});
test('reordering stored preferences is stable and a real preference change has a new revision',async()=>{
 const read=async prefs=>withAccountTorbox(null,{version:3,features:{debrid_settings:prefs}},credential('key'),'owner');
 const a=await read({a:{type:'int',value:1},b:{type:'boolean',value:true}});
 const b=await read({b:{value:true,type:'boolean'},a:{value:1,type:'int'}});
 const changed=await read({a:{type:'int',value:2},b:{type:'boolean',value:true}});
 assert.equal(a.revision,b.revision);assert.notEqual(a.revision,changed.revision);
});
