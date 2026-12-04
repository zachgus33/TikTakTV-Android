import type { Collection } from '../types.ts';

const object = (value:unknown):value is Record<string,unknown> => !!value && typeof value==='object' && !Array.isArray(value);
export function parseCollectionImport(text:string):Collection[] {
  if(new TextEncoder().encode(text).length>8*1024*1024)throw new Error('The collection file exceeds 8 MB.');
  let input:unknown;
  try {input=JSON.parse(text);} catch {throw new Error('Enter valid collection JSON or choose a JSON file.');}
  if(object(input)) input=Array.isArray(input.collections)?input.collections:('id' in input?[input]:input);
  if(!Array.isArray(input)||!input.length)throw new Error('No collections found. Import a Nuvio collection or collection array.');
  const ids=new Set<string>();
  for(const entry of input){
    if(!object(entry)||typeof entry.id!=='string'||!entry.id.trim()||typeof entry.title!=='string'||!entry.title.trim()||!Array.isArray(entry.folders))throw new Error('Every collection needs an ID, title and folders array.');
    if(ids.has(entry.id))throw new Error('The import contains duplicate collection IDs.');ids.add(entry.id);
    for(const folder of entry.folders){
      if(!object(folder)||typeof folder.id!=='string'||!folder.id.trim()||typeof folder.title!=='string')throw new Error('Every folder needs an ID and title.');
      for(const key of ['sources','catalogSources'])if(folder[key]!=null&&(!Array.isArray(folder[key])||!(folder[key] as unknown[]).every(object)))throw new Error('Folder sources must be arrays of source records.');
    }
  }
  // Keep complete records, including artwork, focus styles, native source
  // fields and fields added by newer clients.
  return input as Collection[];
}
export function mergeCollectionImport(current:Collection[],incoming:Collection[]):Collection[]{
  const rows=new Map(current.map(row=>[row.id,row]));
  for(const row of incoming)rows.set(row.id,row);
  return [...rows.values()];
}
export function collectionCounts(rows:Collection[]){
  return {collections:rows.length,folders:rows.reduce((sum,row)=>sum+row.folders.length,0),sources:rows.reduce((sum,row)=>sum+row.folders.reduce((count,folder)=>{
    const sources=(folder as unknown as {sources?:unknown[]}).sources;
    return count+(sources?.length?sources.length:folder.catalogSources?.length||0);
  },0),0)};
}
