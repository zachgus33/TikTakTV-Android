import {useEffect,useRef,useState} from 'react';
import {Download,Trash2,Upload} from 'lucide-react';
import type {Collection} from '../types';
import {loadCollections,saveCollections} from '../lib/account';
import {parseCollectionImport,mergeCollectionImport,collectionCounts} from '../lib/collectionImport';

export function CollectionsManager({profileIndex,collections,onSaved}:{profileIndex:number;collections:Collection[];onSaved(rows:Collection[]):void}){
  const [text,setText]=useState('');const [preview,setPreview]=useState<Collection[]|null>(null);
  const [message,setMessage]=useState('');const [busy,setBusy]=useState(false);const [deleteAll,setDeleteAll]=useState(false);
  const generation=useRef(0);
  useEffect(()=>{generation.current++;setBusy(false);setPreview(null);setText('');setMessage('');setDeleteAll(false);return()=>{generation.current++;};},[profileIndex]);
  const counts=collectionCounts(collections);
  async function save(next:Collection[]){
    const current=++generation.current;setBusy(true);setMessage('Saving collections…');
    try{
      const rows=await saveCollections(profileIndex,next);
      if(generation.current!==current)return;
      onSaved(rows);setPreview(null);setText('');setDeleteAll(false);setMessage('Collections saved to your account.');
    }catch(error){if(generation.current===current)setMessage(error instanceof Error?error.message:'Could not save collections.');}
    finally{if(generation.current===current)setBusy(false);}
  }
  function review(value:string){setText(value);try{const rows=parseCollectionImport(value);setPreview(rows);setMessage('Review the import, then apply it. Existing collection IDs will be updated.');}catch(error){setPreview(null);setMessage((error as Error).message);}}
  async function file(file:File|undefined){if(!file)return;const current=generation.current;if(file.size>8*1024*1024){setMessage('The collection file exceeds 8 MB.');return;}try{const value=await file.text();if(generation.current===current)review(value);}catch{setMessage('Could not read that collection file.');}}
  function exportJson(){const url=URL.createObjectURL(new Blob([JSON.stringify(collections,null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='TikTakTV-collections.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  async function refresh(){
    const current=++generation.current;setBusy(true);
    try{const rows=await loadCollections(profileIndex);if(generation.current===current){onSaved(rows);setMessage('Collections refreshed.');}}
    catch{if(generation.current===current)setMessage('Could not refresh collections.');}
    finally{if(generation.current===current)setBusy(false);}
  }
  return <section className="collections-manager" aria-label="Manage collections">
    <div className="collection-manager-heading"><div><h2>Collections</h2><p>Import your Nuvio collections, or remove collections from this profile.</p></div><div className="collection-manager-actions">
      <button className="secondary" disabled={busy} onClick={()=>void refresh()}>Refresh</button>
      <button className="secondary" disabled={busy||!collections.length} onClick={exportJson}><Download size={16}/>Export JSON</button>
      <button className="danger" disabled={busy||!collections.length} onClick={()=>setDeleteAll(true)}><Trash2 size={16}/>Delete all</button>
    </div></div>
    <p>{counts.collections} collections · {counts.folders} folders · {counts.sources} sources</p>
    <label className="collection-file-import">Import a JSON file<input type="file" accept=".json,application/json" disabled={busy} onChange={event=>{void file(event.target.files?.[0]);event.target.value='';}}/></label>
    <label>Or paste collection JSON<textarea value={text} onChange={event=>{setText(event.target.value);setPreview(null);}} rows={4} disabled={busy} spellCheck={false}/></label>
    <button className="secondary" disabled={busy||!text.trim()} onClick={()=>review(text)}><Upload size={16}/>Review import</button>
    {preview&&<div className="collection-import-preview"><p>{collectionCounts(preview).collections} collections · {collectionCounts(preview).folders} folders · {collectionCounts(preview).sources} sources</p><p>{preview.map(row=>row.title).join(', ')}</p><button className="primary" disabled={busy} onClick={()=>void save(mergeCollectionImport(collections,preview))}>Import collections</button></div>}
    {deleteAll&&<div className="collection-import-preview" role="alertdialog" aria-label="Delete all collections"><p>Delete all {collections.length} collections from this profile?</p><button className="danger" disabled={busy} onClick={()=>void save([])}>Confirm delete all</button><button className="secondary" disabled={busy} onClick={()=>setDeleteAll(false)}>Cancel</button></div>}
    <ul className="collection-management-list">{collections.map(row=><li key={row.id}><div><strong>{row.title}</strong><small>{row.folders.length} folders · {collectionCounts([row]).sources} sources</small></div><button className="danger" disabled={busy} aria-label={'Delete '+row.title} onClick={()=>void save(collections.filter(item=>item.id!==row.id))}><Trash2 size={16}/>Delete</button></li>)}</ul>
    {!collections.length&&<p>No collections yet. Import JSON above to add your browsing rows.</p>}
    {message&&<p role="status">{message}</p>}
  </section>;
}
