import { spawn, spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';

export const audioAvailable = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
let activeConversions = 0;

// Input stays on the registered media relay, including its redirect/header rules.
// PCM avoids depending on the browser's DTS/TrueHD/Dolby audio decoders.
export async function convertedAudio(request, source) {
  if (!audioAvailable || activeConversions >= 8) return new Response(null, { status: 503 });
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const start = Number(url.searchParams.get('start') || 0);
  const track = Number(url.searchParams.get('track') || 0);
  if (!Number.isFinite(start) || start < 0 || start > 864000 || !Number.isInteger(track) || track < 0 || track > 99) {
    return new Response(null, { status: 400 });
  }
  const child = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin',
    '-ss', String(start), '-i', source, '-map', '0:a:' + track, '-vn', '-sn', '-dn',
    '-ac', '2', '-ar', '48000', '-acodec', 'pcm_f32le', '-f', 'f32le', 'pipe:1'],
  { stdio: ['ignore', 'pipe', 'ignore'] });
  activeConversions++;
  const stop = () => { child.kill('SIGKILL'); };
  request.signal.addEventListener('abort', stop, { once: true });
  if (request.signal.aborted) stop();
  const reader = Readable.toWeb(child.stdout).getReader();
  child.on('error', stop);
  child.on('close', () => { activeConversions--; request.signal.removeEventListener('abort', stop); });
  let timer;
  try {
    const first = await Promise.race([reader.read(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Audio preparation timed out.')), 20000);
      child.once('error', reject);
    })]);
    if (first.done) { stop(); return new Response(null, { status: 502 }); }
    const body = new ReadableStream({
      start(controller) { controller.enqueue(first.value); },
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) controller.close();
          else controller.enqueue(chunk.value);
        } catch (error) { controller.error(error); stop(); }
      },
      cancel() { stop(); return reader.cancel().catch(() => {}); }
    });
    return new Response(body, { headers: { 'Content-Type': 'application/octet-stream',
      'Cache-Control': 'no-store', 'X-Audio-Sample-Rate': '48000', 'X-Audio-Channels': '2' } });
  } catch { stop(); return new Response(null, { status: 502 }); }
  finally { clearTimeout(timer); }
}
