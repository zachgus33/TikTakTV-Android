import { fileURLToPath } from "node:url";
import { cp, mkdir } from 'node:fs/promises';
const target = new URL('../public/iptv/', import.meta.url);
await mkdir(target, { recursive: true });
await cp(new URL('../../dist/', import.meta.url), target, { recursive: true });
const { build } = await import('esbuild');
await build({
  entryPoints: [fileURLToPath(new URL('../iptv/guide-worker.mjs', import.meta.url))],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  outfile: fileURLToPath(new URL('guide-worker.js', target))
});
await cp(new URL('../iptv/saxes.LICENSE', import.meta.url), new URL('saxes.LICENSE', target));
await cp(new URL('../node_modules/xmlchars/LICENSE', import.meta.url), new URL('xmlchars.LICENSE', target));
