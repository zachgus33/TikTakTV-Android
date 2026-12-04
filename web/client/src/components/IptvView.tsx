import { useEffect, useRef, useState } from "react";
import type { AddonRow, InstalledAddon } from "../types";

export function IptvView({ page, addons, onImportAddons }: {
  page: string; addons: InstalledAddon[]; onImportAddons(rows: AddonRow[]): Promise<void>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const [ready, setReady] = useState(false);
  const source = useRef(import.meta.env.BASE_URL + "iptv/index.html?embedded=1#" + page);
  function sendAddons() {
    frame.current?.contentWindow?.postMessage({ type: "tiktaktv:addons", addons }, location.origin);
  }
  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (loaded.current && target) target.location.hash = page;
  }, [page]);
  useEffect(() => { if (ready) sendAddons(); }, [addons, ready]);
  useEffect(() => {
    async function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.origin !== location.origin ||
          event.data?.type !== "tiktaktv:import-addons" || !Array.isArray(event.data.addons)) return;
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
  }, [onImportAddons]);
  return <iframe ref={frame} className="iptv-frame" title="TikTakTV IPTV" src={source.current}
    data-ready={ready} style={{ visibility: ready ? "visible" : "hidden" }}
    onLoad={() => {
      loaded.current = true;
      setReady(true);
      if (frame.current?.contentWindow) frame.current.contentWindow.location.hash = page;
      sendAddons();
    }}
    allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />;
}
