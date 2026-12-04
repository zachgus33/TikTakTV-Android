import { useEffect, useState } from "react";
import type { Stream } from "../types";

export function useMediaRelay(stream: Stream, native: boolean) {
  const [prepared, setPrepared] = useState<{ source: string | undefined; url: string | undefined; audioUrl?: string }>({ source: undefined, url: undefined });
  useEffect(() => {
    if (native || !stream.url || !/^https?:\/\//i.test(stream.url)) {
      setPrepared({ source: stream.url, url: stream.url });
      return;
    }
    let disposed = false;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    fetch("/api/media/register", {
      method: "POST", credentials: "same-origin", signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: stream.url, headers: stream.behaviorHints?.proxyHeaders?.request })
    }).then(async response => {
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (!disposed) setPrepared({ source: stream.url, url: new URL(result.url, location.origin).href,
        audioUrl: result.audioUrl ? new URL(result.audioUrl, location.origin).href : undefined });
    }).catch(() => {
      if (!disposed) setPrepared({ source: stream.url, url: stream.url });
    }).finally(() => clearTimeout(timer));
    return () => { disposed = true; clearTimeout(timer); controller.abort(); };
  }, [stream, native]);
  return { url: prepared.source === stream.url ? prepared.url : undefined,
    audioUrl: prepared.source === stream.url ? prepared.audioUrl : undefined, pending: prepared.source !== stream.url };
}
