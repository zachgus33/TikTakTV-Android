import { ALL_FORMATS, Input, UrlSource } from 'mediabunny';

export const needsCompatibleAudio = (codecs: Array<string | null>) =>
  codecs.some(codec => codec === null || /^(?:ac-?3|e-?ac-?3|dts(?:-hd)?|dca|truehd|mlp)$/i.test(codec));

// Opaque provider URLs often omit both the extension and the audio codec.
// Inspect the tracks while native playback starts, including on Firefox where
// the decoded-audio byte counters do not exist.
export async function probeAudioCodecs(url: string, signal: AbortSignal,
  headers?: Record<string, string>): Promise<Array<string | null>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(url, {
    maxCacheSize: 2 * 1024 * 1024,
    requestInit: headers ? { headers } : undefined,
    fetchFn: (resource, init) => fetch(resource, { ...init, credentials: 'omit',
      signal: AbortSignal.any([controller.signal, ...(init?.signal ? [init.signal] : [])]) })
  }) });
  // Mark the parser disposed before aborting its background prefetch. Doing
  // these in reverse order lets Firefox report an unhandled AbortError after
  // a successful probe, because the worker still considers that read active.
  const dispose = () => { input.dispose();controller.abort(); };
  signal.addEventListener('abort', dispose, { once: true });
  if (signal.aborted) dispose();
  try {
    return await Promise.race([
      input.getAudioTracks().then(tracks => Promise.all(tracks.map(track => track.getCodec()))),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Audio probe timed out.')), 5000); })
    ]);
  } finally { clearTimeout(timer);signal.removeEventListener('abort', dispose);dispose(); }
}
