import assert from "node:assert/strict";
import { test } from "node:test";
import { analyzeCommand, estimateDb, recordCommand, segmentSpeech, similarity } from "../web/voice.mjs";

const tones = [320, 960, 1600];
function syllables({ frequencies = tones, gain = 0.08, speed = 1, sampleRate = 48000, lead = 0.13 } = {}) {
  const span = 0.24 / speed;
  const audio = new Float32Array(Math.round(sampleRate * (lead + frequencies.length * span + 0.16)));
  for (let i = Math.ceil(lead * sampleRate); i < audio.length; i++) {
    const t = i / sampleRate - lead;
    const syllable = Math.floor(t / span);
    if (syllable >= frequencies.length) break;
    const frequency = frequencies[syllable];
    const envelope = Math.max(0, Math.sin(Math.PI * ((t / span) % 1))) ** 0.7;
    audio[i] = envelope * gain * (Math.sin(2 * Math.PI * frequency * t) +
      0.3 * Math.sin(4 * Math.PI * frequency * t));
  }
  return audio;
}

test("command remains recognizable with different timing, microphone gain and sample rate", () => {
  const { sample, db } = analyzeCommand(syllables(), 48000);
  const repeat = analyzeCommand(syllables({ gain: 0.04, speed: 1.2, sampleRate: 44100, lead: 0.47 }), 44100);
  assert.equal(similarity(sample, sample), 1);
  assert.ok(similarity(sample, repeat.sample) >= 0.83);
  assert.ok(Math.abs(db - repeat.db - 6) <= 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sample)), sample);
  assert.ok(sample.every(row => row.length === 16));
});

test("unrelated sounds and a reordered sequence fail the command threshold", () => {
  const { sample } = analyzeCommand(syllables(), 48000);
  for (const frequencies of [[2200, 2900, 4000], [...tones].reverse()]) {
    const other = analyzeCommand(syllables({ frequencies }), 48000);
    assert.ok(similarity(sample, other.sample) < 0.83);
  }
});

test("rejects empty/silent/too short recordings and malformed saved templates", () => {
  assert.throws(() => analyzeCommand([], 48000), /录音数据/);
  assert.throws(() => analyzeCommand(new Float32Array(48000), 48000), /没有听清/);
  assert.throws(() => analyzeCommand(new Float32Array(1000).fill(0.2), 48000), /没有听清/);
  assert.equal(similarity([], []), 0);
  assert.equal(similarity([[NaN]], [[NaN]]), 0);
});

test("loudness is bounded and relative to digital microphone gain", () => {
  assert.equal(estimateDb(0), 0);
  assert.equal(estimateDb(10 ** ((65 - 90) / 20)), 65);
  assert.equal(estimateDb(1), 90);
});

test("microphone resources are released if consent arrives after cancellation", async t => {
  const abort = new AbortController();
  let consent, closed = 0, stopped = 0;
  class FakeContext {
    audioWorklet = { addModule: async () => {} };
    async resume() {}
    async close() { closed++; }
  }
  const saved = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", { configurable: true,
    value: { getUserMedia: () => new Promise(resolve => { consent = resolve; }) } });
  globalThis.AudioContext = FakeContext;
  globalThis.AudioWorkletNode = class {};
  t.after(() => {
    if (saved) Object.defineProperty(navigator, "mediaDevices", saved);
    else delete navigator.mediaDevices;
    delete globalThis.AudioContext;
    delete globalThis.AudioWorkletNode;
  });

  const pending = recordCommand({ signal: abort.signal });
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(closed, 1);
  consent({ getTracks: () => [{ stop: () => stopped++ }] });
  await Promise.resolve();
  assert.equal(stopped, 1);
});

test("continuous input yields two separate phrases, and silence does not count", () => {
  const sr = 48000;
  const phrases = [], misses = [];
  const accept = segmentSpeech(sr, {
    onAudio: input => phrases.push(analyzeCommand(input, sr)),
    onMiss: message => misses.push(message),
  });
  const feed = data => {
    for (let i = 0; i < data.length; i += 1024) accept(data.subarray(i, i + 1024));
  };
  const silence = new Float32Array(sr);
  feed(silence);
  feed(syllables());
  feed(silence);
  feed(syllables({ gain: 0.04, speed: 1.1 }));
  feed(silence);
  assert.equal(phrases.length, 2);
  assert.ok(similarity(phrases[0].sample, phrases[1].sample) >= 0.83);
  assert.deepEqual(misses, []);
});

test("short clicks and sustained sound do not repeatedly use up attempts", () => {
  const sr = 48000;
  const utterances = [], misses = [];
  const accept = segmentSpeech(sr, { onAudio: pcm => utterances.push(pcm), onMiss: text => misses.push(text) });
  const feed = (amplitude, blocks) => {
    for (let i = 0; i < blocks; i++) accept(new Float32Array(1024).fill(amplitude));
  };
  feed(0.1, 1); feed(0, 24);
  feed(0.15, 750); feed(0, 24);
  assert.equal(utterances.length, 0);
  assert.equal(misses.length, 2);
  feed(0.1, 40); feed(0, 24);
  assert.equal(utterances.length, 1);
});

test("listener can re-arm in a room with steady background noise", () => {
  const completed = [], missed = [];
  const accept = segmentSpeech(48000, { onAudio: pcm => completed.push(pcm), onMiss: text => missed.push(text) });
  const background = new Float32Array(1024).fill(0.008);
  for (let i = 0; i < 350; i++) accept(background);
  assert.equal(completed.length, 0);
  assert.equal(missed.length, 1);
  for (let i = 0; i < 25; i++) accept(new Float32Array(1024).fill(0.12));
  for (let i = 0; i < 25; i++) accept(background);
  assert.equal(completed.length, 1);
});
