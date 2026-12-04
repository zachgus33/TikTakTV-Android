import { useEffect, useRef, useState } from "react";

export function IptvView({ page }: { page: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const [ready, setReady] = useState(false);
  const source = useRef(import.meta.env.BASE_URL + "iptv/index.html?embedded=1#" + page);
  useEffect(() => {
    const target = frame.current?.contentWindow;
    if (loaded.current && target) target.location.hash = page;
  }, [page]);
  return <iframe ref={frame} className="iptv-frame" title="TikTakTV IPTV" src={source.current} data-ready={ready} style={{ visibility: ready ? "visible" : "hidden" }}
    onLoad={() => {
      loaded.current = true;
      setReady(true);
      if (frame.current?.contentWindow) frame.current.contentWindow.location.hash = page;
    }}
    allow="autoplay; fullscreen; picture-in-picture" allowFullScreen />;
}
