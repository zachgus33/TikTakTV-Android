import test from 'node:test';import assert from 'node:assert/strict';
import {parseCollectionImport,mergeCollectionImport,collectionCounts} from '../src/lib/collectionImport.ts';
const collection={id:'collection-one',title:'Discover',pinToTop:true,focusGlow:true,folders:[{id:'folder-one',title:'For you',tileShape:'LANDSCAPE',sources:[{provider:'trakt',traktListId:123,future:'retained'}],catalogSources:[]}]};
test('imports complete Nuvio arrays, share records and collection wrappers without losing source or style data',()=>{
  for(const input of [[collection],collection,{version:1,collections:[collection]}]){
    const imported=parseCollectionImport(JSON.stringify(input));assert.deepEqual(imported,[collection]);assert.equal(imported[0].focusGlow,true);
    assert.deepEqual(collectionCounts(imported),{collections:1,folders:1,sources:1});
  }
});
test('merge replaces matching IDs and keeps unrelated collections in order',()=>{
 const other={...collection,id:'other',title:'Other'};const updated={...collection,title:'Updated'};
 assert.deepEqual(mergeCollectionImport([collection,other],[updated]),[updated,other]);
});
test('invalid JSON, duplicate IDs and malformed folders fail before any mutation',()=>{
 for(const input of ['bad','[]',JSON.stringify([collection,collection]),JSON.stringify([{id:'bad',title:'Bad',folders:[{}]}])]) assert.throws(()=>parseCollectionImport(input));
});
