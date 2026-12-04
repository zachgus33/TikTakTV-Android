import test from 'node:test';
import assert from 'node:assert/strict';
import { MediabunnyPlayer } from '../src/lib/mediabunnyPlayer.ts';
import { needsCompatibleAudio } from '../src/lib/mediaAudio.ts';

test('opaque movie URLs recover Dolby and DTS based on their audio tracks', () => {
  assert.equal(needsCompatibleAudio(['ac3']), true);
  assert.equal(needsCompatibleAudio(['eac3', 'aac']), true);
  assert.equal(needsCompatibleAudio(['dts']), true);
  assert.equal(needsCompatibleAudio(['aac', 'opus']), false);
  assert.equal(needsCompatibleAudio([]), false);
  assert.equal(needsCompatibleAudio([null]), true);
});

test('compatible PCM audio preserves stereo samples across arbitrary network chunk boundaries', async () => {
  const samples = new Float32Array([.25, -.25, .5, -.5, .75, -.75, 1, -1]);
  const bytes = new Uint8Array(samples.buffer);
  const scheduled = [[], []];
  const player = new MediabunnyPlayer('https://source.invalid/movie.mkv', {}, () => {});
  player.context = { currentTime: 0,
    createBuffer(channels, count, rate) {
      const planes = Array.from({ length: channels }, () => new Float32Array(count));
      return { duration: count / rate, getChannelData: index => planes[index] };
    },
    createBufferSource() {
      return { playbackRate: { value: 1 }, connect() {}, start() { for (let c = 0; c < 2; c++) scheduled[c].push(...this.buffer.getChannelData(c)); } };
    }
  };
  player.gain = {};
  player.pictureReady = Promise.resolve();
  player.pcmReader = new ReadableStream({ start(controller) {
    for (const [from, until] of [[0, 3], [3, 11], [11, 17], [17, 32]]) controller.enqueue(bytes.slice(from, until));
    controller.close();
  } }).getReader();
  await player.runPcmAudio(0);
  assert.deepEqual(scheduled[0], [.25, .5, .75, 1]);
  assert.deepEqual(scheduled[1], [-.25, -.5, -.75, -1]);
});

test('pausing compatible audio cancels its reader and server conversion', () => {
  const player = new MediabunnyPlayer('https://source.invalid/movie.mkv', {}, () => {});
  const controller = new AbortController();
  let cancelled = false;
  player.pcmController = controller;
  player.pcmReader = { cancel() { cancelled = true; return Promise.resolve(); } };
  player.playing = true;
  player.pause();
  assert.equal(controller.signal.aborted, true);
  assert.equal(cancelled, true);
  assert.equal(player.pcmReader, null);
});

test('repeated Play taps share one compatible-audio preparation', async () => {
  const player = new MediabunnyPlayer('https://source.invalid/movie.mkv', {}, () => {});
  player.pcmFallback = true;
  let finish;
  let preparations = 0;
  player.preparePcm = () => { preparations++; return new Promise(resolve => { finish = resolve; }); };
  player.run = () => {};
  const first = player.play();
  const second = player.play();
  finish();
  await Promise.all([first, second]);
  assert.equal(preparations, 1);
  assert.equal(player.paused, false);
});
