import {recordOf,type SettingsBlob} from './settingsBlob.ts';
import type {ProviderCredentialRow} from './providerCredentials.ts';
import {portableSetup,type SharedSetup} from './sharedSetup.ts';

/** Older accounts already sync TorBox through native credential/settings rows
 * even when they have never imported a TikTakTV Friend Code. */
export async function withAccountTorbox(document:SharedSetup|null,blob:SettingsBlob,rows:ProviderCredentialRow[],ownerId:string):Promise<SharedSetup|null> {
  if(document && Object.hasOwn(document.setup,'torbox'))return document;
  const raw=rows.find(row=>row.provider.toLowerCase()==='debrid:torbox')?.credentialJson.api_key;
  const apiKey=typeof raw==='string'?raw.trim():'';
  if(!apiKey)return document;
  const nativePreferences=structuredClone(recordOf(blob.features.debrid_settings));
  delete nativePreferences.premiumize_api_key;
  delete nativePreferences.real_debrid_api_key;
  if(Object.hasOwn(nativePreferences,'torbox_api_key'))nativePreferences.torbox_api_key={type:'string',value:apiKey};
  const torbox={apiKey,nativePreferences};
  const serialized=JSON.stringify(torbox,(_,value)=>value && typeof value==='object' && !Array.isArray(value)
    ?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(serialized));
  const revision=(document?.revision||'native-account')+':torbox-'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  return {version:1,ownerId,revision,setup:portableSetup({...document?.setup,torbox})};
}
