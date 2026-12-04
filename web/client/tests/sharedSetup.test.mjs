import assert from 'node:assert/strict';
import test from 'node:test';
import { emptySettingsBlob } from '../src/lib/settingsBlob.ts';
import { portableSetup, withSharedSetup, sharedSetupFromBlob, mergeSharedSetup, changedSetup } from '../src/lib/sharedSetup.ts';

test('friend setup preserves complete selected data and excludes downloaded guide cache', () => {
  const setup = { addons: [{url: 'https://addon.test/private-token/manifest.json', future: { key: 'all-data' }}], torbox: { apiKey: 'shared-key', preferences: { quality: '4k' } }, liveTv: { channels: [{url: 'https://tv.test/u/p/1', id:'one'}], xtream: {password:'provider-key'}, programs: [['one',[{name:'Cached'}]]], guideUpdatedAt:123 } };
  const portable = portableSetup(setup);
  assert.equal(portable.torbox.apiKey, 'shared-key');
  assert.equal(portable.addons[0].future.key, 'all-data');
  assert.equal(portable.liveTv.xtream.password, 'provider-key');
  assert.equal(portable.liveTv.programs, undefined);
  assert.ok(setup.liveTv.programs);
});

test('web writes a native typed feature without replacing any TV preferences', () => {
  const blob = { ...emptySettingsBlob(), future: 5, features: { player_settings: { volume: {type:'int',value:80} } } };
  const doc = mergeSharedSetup(null,'account', {torbox:{apiKey:'one'}},'revision');
  const next = withSharedSetup(blob, doc);
  assert.deepEqual(next.features.player_settings, blob.features.player_settings);
  assert.equal(next.future, 5);
  assert.deepEqual(sharedSetupFromBlob(next,'account'),doc);
  assert.throws(() => sharedSetupFromBlob(next,'other'), /different account/);
});

test('independent web and TV clients merge selected categories in both directions', () => {
  let remote = emptySettingsBlob();
  const save = (patch,revision) => { remote=withSharedSetup(remote,mergeSharedSetup(sharedSetupFromBlob(remote,'user'),'user',patch,revision)); };
  save({addons:[{url:'https://one.test/config/manifest.json'}],torbox:{apiKey:'full-key'}},'web');
  const tv=sharedSetupFromBlob(JSON.parse(JSON.stringify(remote)),'user');
  assert.equal(tv.setup.torbox.apiKey,'full-key');
  save({liveTv:{xtream:{user:'name',password:'pass'},channels:[]}},'tv');
  const web=sharedSetupFromBlob(JSON.parse(JSON.stringify(remote)),'user');
  assert.deepEqual(web.setup.addons,tv.setup.addons);
  assert.equal(web.setup.liveTv.xtream.password,'pass');
  assert.deepEqual(changedSetup(tv.setup,web.setup), {liveTv:web.setup.liveTv});
});

test('malformed setup cannot silently overwrite saved setup', () => {
  assert.throws(()=>portableSetup({unexpected:'value'}));
  assert.throws(()=>sharedSetupFromBlob({features:{tiktaktv_shared_setup:{document:{type:'string',value:'broken'}}}},'user'));
});

test('a large provider library syncs its login without uploading downloaded channels or guide', () => {
  const setup={liveTv:{channels:Array.from({length:56_000},(_,id)=>({id:String(id),name:'Channel '+id,url:'https://tv.test/private-user/private-password/'+id})),programs:[['guide',Array.from({length:100_000},()=>({name:'Programme'}))]],xtream:{server:'https://tv.test',user:'private-user',password:'private-password',live:true,vod:true},guideUrl:'https://tv.test/xmltv.php'}};
  const result=portableSetup(setup);
  assert.deepEqual(result.liveTv.channels,[]);
  assert.equal(result.liveTv.hydrateFromSources,true);
  assert.equal(result.liveTv.xtream.password,'private-password');
  assert.ok(JSON.stringify(result).length<1024);
  assert.equal(setup.liveTv.channels.length,56_000);
});

test('sharing Live TV does not implicitly bundle unrelated VPN or Usenet credentials', () => {
  const result=portableSetup({liveTv:{channels:[],nativeSettings:{playlists:{t:'str',v:'[]'},vpn_profiles_v1:{v:'vpn-key'},usenet_sources_v1_p1:{v:'usenet-key'},tv_setting_v1_datastore_1_debrid_settings:{v:'other-secret'}}}});
  assert.deepEqual(Object.keys(result.liveTv.nativeSettings),['playlists']);
});
