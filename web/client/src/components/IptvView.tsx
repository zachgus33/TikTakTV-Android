import { useEffect, useRef, useState } from "react";
import type { AddonRow, InstalledAddon, Session, Collection } from "../types";

import { rpc, updateProviderCredential, type ProviderCredentialRow } from "../lib/account";
import { useSharedAccountSetup } from "../lib/useSharedAccountSetup";
import { validIptvMessage } from '../lib/iptvBridge';
import {changedSetup,portableSetup,type PortableSetup} from '../lib/sharedSetup';

export function IptvView({ page, addons, collections, session, profileIndex, onImportAddons, onImportCollections, onImportCredentials, onNavigate }: {
  onImportCollections(rows:Collection[]):void; onImportCredentials(rows:ProviderCredentialRow[]):void;
  session: Session; profileIndex: number; collections: Collection[];
  page: string; onNavigate(page: string): void; addons: InstalledAddon[]; onImportAddons(rows: AddonRow[]): Promise<void>;
}) {
  const shared = useSharedAccountSetup(session, profileIndex);
  const sharedRef = useRef(shared); sharedRef.current = shared;
  const handlers=useRef({onImportAddons,onImportCollections,onImportCredentials});
  handlers.current={onImportAddons,onImportCollections,onImportCredentials};
  const applied=useRef<Record<string,string>>({});
  useEffect(()=>{
    if(!shared.ready) return;
    let current=true;
    const setup=shared.setup;
    async function applyAccountCategories() {
      if(Array.isArray(setup.addons) && applied.current.addons!==JSON.stringify(setup.addons)) {
        await handlers.current.onImportAddons(setup.addons.map((entry,index)=>{
          const row=entry as AddonRow;
          return {...row,enabled:row.enabled!==false,sortOrder:index};
        }));
        if(!current)return;applied.current.addons=JSON.stringify(setup.addons);
      }
      if(Array.isArray(setup.collections) && applied.current.collections!==JSON.stringify(setup.collections) && setup.collections.every(row=>!!row && typeof row==='object' && Array.isArray((row as Collection).folders))) {
        await rpc('sync_push_collections',{p_profile_id:profileIndex,p_collections_json:setup.collections});
        if(!current)return;handlers.current.onImportCollections(setup.collections as Collection[]);applied.current.collections=JSON.stringify(setup.collections);
      }
      if(setup.torbox && applied.current.torbox!==JSON.stringify(setup.torbox)) {
        const key=(setup.torbox as {apiKey?:string}).apiKey;
        if(typeof key==='string') {
          const rows=await updateProviderCredential(profileIndex,'debrid:torbox',key);
          if(!current)return;handlers.current.onImportCredentials(rows);applied.current.torbox=JSON.stringify(setup.torbox);
        }
      }
    }
    void applyAccountCategories().catch(()=>{
      if(current) frame.current?.contentWindow?.postMessage({type:'tiktaktv:setup-save-error'},location.origin);
    });
    return()=>{current=false;};
  },[shared.ready,shared.revision,profileIndex]);
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const [ready, setReady] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [bridgeNonce] = useState(()=>crypto.randomUUID());
  const sentSetup=useRef<PortableSetup>({});
  const source = useRef(import.meta.env.BASE_URL + "iptv/index.html?embedded=1&bridge=" + bridgeNonce + "&scope=" + encodeURIComponent(JSON.stringify([session.backend.url, session.user.id, profileIndex])) + (session.user.id === "tiktaktv-device" ? "&device=1" : "") + "#" + page);
  function sendAddons() {
    frame.current?.contentWindow?.postMessage({ type: "tiktaktv:addons", addons, collections }, location.origin);
  }
  function sendAccountSetup(setup:PortableSetup) {
    const delta=changedSetup(sentSetup.current,setup);
    sentSetup.current={...sentSetup.current,...setup};
    frame.current?.contentWindow?.postMessage({type:'tiktaktv:account-setup',setup:delta},location.origin);
  }
  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (loaded.current && target) target.location.hash = page;
  }, [page]);
  useEffect(() => { if (ready) sendAddons(); }, [addons, collections, ready]);
  useEffect(() => {
    if (ready && shared.ready && !shared.suppressEcho) sendAccountSetup(shared.setup);
  },[ready,shared.ready,shared.revision,shared.setup,shared.suppressEcho]);
  useEffect(() => {
    async function receive(event: MessageEvent) {
      if (!validIptvMessage(event,location.origin,bridgeNonce)) return;
      if (event.data?.type === 'tiktaktv:account-setup-applied') {
        setHydrated(true);
        return;
      }
      if (event.data?.type === "tiktaktv:route") {
        if (event.data.page !== page && ["live", "sports", "multiview", "settings", "friend"].includes(event.data.page)) onNavigate(event.data.page);
        return;
      }
      if (event.data?.type === "tiktaktv:setup-changed") {
        if (!sharedRef.current.ready) return;
        try {
          const setup=portableSetup(event.data.setup);
          sentSetup.current={...sentSetup.current,...setup};
          await sharedRef.current.save(setup);
          frame.current?.contentWindow?.postMessage({type:"tiktaktv:setup-saved",deviceOnly:session.user.id === "tiktaktv-device"},location.origin);
        } catch {
          frame.current?.contentWindow?.postMessage({type:"tiktaktv:setup-save-error"},location.origin);
        }
        return;
      }
      if (event.data?.type !== "tiktaktv:import-addons" || !Array.isArray(event.data.addons)) return;
      try {
        const rows = event.data.addons as AddonRow[];
        if (rows.some(row => typeof row?.url !== "string" || !/^https?:\/\//i.test(row.url))) throw new Error();
        await onImportAddons(rows.map((row, index) => ({ ...row, enabled: row.enabled !== false, sortOrder: index })));
        frame.current?.contentWindow?.postMessage({ type: "tiktaktv:addons-applied" }, location.origin);
      } catch {
        frame.current?.contentWindow?.postMessage({ type: "tiktaktv:addons-error" }, location.origin);
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [onImportAddons, onNavigate, page]);
  return <><div role="status" className="setup-sync-status">{shared.status} <button type="button" onClick={() => { void shared.retry(); }}>Sync now</button></div><iframe ref={frame} className="iptv-frame" aria-label="Live TV and sports" src={source.current}
    data-ready={ready && hydrated} style={{ visibility: ready && shared.ready && hydrated ? "visible" : "hidden" }}
    onLoad={() => {
      loaded.current = true;
      setHydrated(false);
      sentSetup.current={};
      setReady(true);
      if (frame.current?.contentWindow) frame.current.contentWindow.location.hash = page;
      sendAddons();
      if(sharedRef.current.ready)sendAccountSetup(sharedRef.current.setup);
    }}
    allow="autoplay; fullscreen; picture-in-picture" allowFullScreen /></>;
}
