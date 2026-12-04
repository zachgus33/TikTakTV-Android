import { useEffect, useRef, useState } from 'react';
import type { Session } from '../types';
import { loadSharedAccountSetup, saveSharedAccountSetup } from './account';
import { changedSetup, portableSetup, type PortableSetup } from './sharedSetup';
import { platform } from '../platform/index';

export function useSharedAccountSetup(session: Session, profileIndex: number) {
  const scope = JSON.stringify([session.backend.url, session.user.id, profileIndex]);
  const key = 'tiktaktv-setup-outbox:' + scope;
  const [state, setState] = useState<{setup:PortableSetup; revision:string; ready:boolean; suppressEcho:boolean; status:string}>({setup:{},revision:'',ready:false,suppressEcho:false,status:'Loading your saved setup…'});
  const actions = useRef<{save(patch:PortableSetup):Promise<void>;refresh():Promise<void>} | null>(null);
  useEffect(() => {
    let current = true;
    let baseline: PortableSetup = {};
    let outbox: PortableSetup = {};
    let chain: Promise<unknown> = Promise.resolve();
    const deviceOnly = session.user.id === 'tiktaktv-device';
    const assertCurrent = () => { if (!current) throw new Error('Profile changed.'); };
    const status = (text:string) => { if (current) setState(previous=>({...previous,status:text})); };
    const apply = (setup:PortableSetup, revision:string, local=false) => {
      assertCurrent(); baseline=setup;
      setState(previous=>previous.ready && previous.revision===revision ? {...previous,status:deviceOnly?'Saved on this device. Sign in to sync with your TV.':'Setup synced with your account.'} : {setup,revision,ready:true,suppressEcho:local && previous.ready,status:deviceOnly?'Saved on this device. Sign in to sync with your TV.':'Setup synced with your account.'});
    };
    const enqueue = (operation:()=>Promise<void>) => {
      const task=chain.catch(()=>{}).then(operation); chain=task; return task;
    };
    async function flush() {
      assertCurrent();
      if (!Object.keys(outbox).length) return;
      status('Saving setup…');
      const document=await saveSharedAccountSetup(profileIndex,outbox);
      assertCurrent();
      outbox={};
      await platform.storage.remove(key);
      apply(document.setup,document.revision,true);
    }
    async function refresh() {
      assertCurrent();
      await flush();
      const document=await loadSharedAccountSetup(profileIndex);
      assertCurrent();
      apply(document?.setup??{},document?.revision??'empty');
    }
    const fail = () => { status('Account sync unavailable. Your setup is kept on this browser; retry before switching devices.'); };
    setState({setup:{},revision:'',ready:false,suppressEcho:false,status:'Loading your saved setup…'});
    const started=enqueue(async()=>{
      outbox=portableSetup(await platform.storage.get(key)??{});
      await refresh();
    }).catch(()=>{
      fail();

    });
    actions.current={
      save:patch=>enqueue(async()=>{
        await started;assertCurrent();
        const changes=changedSetup(baseline,portableSetup(patch));
        if (!Object.keys(changes).length) return;
        outbox={...outbox,...changes};
        // Persist before attempting the network; failed saves survive reloads.
        await platform.storage.set(key,outbox);
        await flush();
      }).catch(error=>{fail();throw error;}),
      refresh:()=>enqueue(refresh).catch(fail),
    };
    const focus=()=>{ void actions.current?.refresh(); };
    window.addEventListener('focus',focus);
    const timer=setInterval(focus,30_000);
    return()=>{current=false;actions.current=null;clearInterval(timer);window.removeEventListener('focus',focus);};
  },[scope,key,profileIndex,session.user.id]);
  return {...state,save:(patch:PortableSetup)=>actions.current?.save(patch)??Promise.reject(new Error('Setup is still loading.')),retry:()=>actions.current?.refresh()};
}
