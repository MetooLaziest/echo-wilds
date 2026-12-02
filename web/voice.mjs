// The same module runs on the page and in an AudioWorklet. Only the page
// computes fingerprints. PCM stays in memory for the duration of one command.
const captureSeconds = 2.4;
const rate = 12000;
const windowSize = 300;
const hop = 240;
const fftSize = 512;
const bands = 15;
const maxFrames = 80;

if (typeof AudioWorkletProcessor !== "undefined") {
  class CommandCapture extends AudioWorkletProcessor {
    constructor() {
      super();
      this.buffer = new Float32Array(1024);
      this.used = 0;
    }

    process(inputs) {
      const input = inputs[0]?.[0];
      if (!input) return true;
      let offset = 0;
      while (offset < input.length) {
        const count = Math.min(input.length - offset, this.buffer.length - this.used);
        this.buffer.set(input.subarray(offset, offset + count), this.used);
        offset += count;
        this.used += count;
        if (this.used === this.buffer.length) {
          this.port.postMessage(this.buffer, [this.buffer.buffer]);
          this.buffer = new Float32Array(1024);
          this.used = 0;
        }
      }
      return true;
    }
  }
  registerProcessor("echo-command-capture", CommandCapture);
}

function rms(buffer) {
  let power = 0;
  for (const value of buffer) power += value * value;
  return Math.sqrt(power / Math.max(1, buffer.length));
}

// Game loudness uses microphone RMS with an arbitrary 90 dB offset.
// Hardware gain, operating-system processing and microphone distance affect it.
export function estimateDb(amplitude) {
  return Math.round(Math.max(0, Math.min(90, 90 + 20 * Math.log10(Math.max(1e-9, amplitude)))));
}

function resample(input, inputRate) {
  const ratio = inputRate / rate;
  const result = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < result.length; i++) {
    const start = i * ratio;
    const end = (i + 1) * ratio;
    let sum = 0;
    for (let j = Math.floor(start); j < Math.ceil(end) && j < input.length; j++) {
      sum += input[j] * (Math.min(j + 1, end) - Math.max(j, start));
    }
    result[i] = sum / ratio;
  }
  return result;
}

const hann = Float32Array.from({ length: windowSize }, (_, i) =>
  0.5 - 0.5 * Math.cos(2 * Math.PI * i / (windowSize - 1)));
const reverse = Uint16Array.from({ length: fftSize }, (_, index) => {
  let result = 0;
  for (let size = fftSize; size > 1; size /= 2) {
    result = (result << 1) | (index & 1);
    index >>= 1;
  }
  return result;
});

function powerSpectrum(window) {
  const real = new Float32Array(fftSize);
  const imag = new Float32Array(fftSize);
  for (let i = 0; i < window.length; i++) real[reverse[i]] = window[i] * hann[i];
  for (let size = 2; size <= fftSize; size *= 2) {
    for (let k = 0; k < size / 2; k++) {
      const phase = -2 * Math.PI * k / size;
      const cos = Math.cos(phase);
      const sin = Math.sin(phase);
      for (let a = k; a < fftSize; a += size) {
        const b = a + size / 2;
        const re = real[b] * cos - imag[b] * sin;
        const im = real[b] * sin + imag[b] * cos;
        real[b] = real[a] - re;
        imag[b] = imag[a] - im;
        real[a] += re;
        imag[a] += im;
      }
    }
  }
  return real.subarray(0, fftSize / 2).map((v, i) => v * v + imag[i] * imag[i]);
}

// Triangular filters spaced on the mel scale. A normalized, compressed
// spectrum retains speech timbre while reducing dependence on microphone gain.
const mel = hz => 2595 * Math.log10(1 + hz / 700);
const frequencies = Array.from({ length: bands + 2 }, (_, i) =>
  700 * (10 ** ((mel(80) + (mel(5400) - mel(80)) * i / (bands + 1)) / 2595) - 1));

function frameFeatures(window, amplitude, peak, gate) {
  const spectrum = powerSpectrum(window);
  const vector = [];
  let norm = 0;
  for (let i = 0; i < bands; i++) {
    const [left, center, right] = frequencies.slice(i, i + 3);
    let energy = 0;
    for (let bin = Math.ceil(left * fftSize / rate); bin * rate / fftSize < right; bin++) {
      const hz = bin * rate / fftSize;
      const weight = hz <= center ? (hz - left) / (center - left) : (right - hz) / (right - center);
      energy += spectrum[bin] * weight;
    }
    const value = amplitude >= gate ? energy ** 0.35 : 0;
    vector.push(value);
    norm += value * value;
  }
  const scale = Math.sqrt(norm) || 1;
  const features = vector.map(value => Math.round(1000 * value / scale) / 1000);
  features.push(Math.round(1000 * Math.sqrt(amplitude / peak)) / 1000);
  return features;
}

export function analyzeCommand(input, inputRate) {
  if (!input?.length || !Number.isFinite(inputRate) || inputRate < 8000)
    throw new Error("录音数据不完整，请再试一次。");
  const audio = resample(input, inputRate);
  const frames = [];
  for (let i = 0; i + windowSize <= audio.length; i += hop) {
    const window = audio.subarray(i, i + windowSize);
    frames.push({ window, amplitude: rms(window) });
  }
  const peak = frames.reduce((p, f) => Math.max(p, f.amplitude), 0);
  const gate = Math.max(0.0025, peak * 0.08);
  const active = frames.filter(f => f.amplitude >= gate);
  if (active.length < 6) throw new Error("没有听清完整口令，请靠近麦克风再说一次。");
  const start = frames.indexOf(active[0]);
  const end = frames.indexOf(active[active.length - 1]);
  const count = Math.min(maxFrames, end - start + 1);
  const sample = Array.from({ length: count }, (_, i) => {
    const frame = frames[start + Math.round(i * (end - start) / (count - 1))];
    return frameFeatures(frame.window, frame.amplitude, peak, gate);
  });
  const activeRms = Math.sqrt(active.reduce((sum, f) => sum + f.amplitude ** 2, 0) / active.length);
  return { sample, db: estimateDb(activeRms) };
}

export function validSample(sequence) {
  return Array.isArray(sequence) && sequence.length >= 1 && sequence.length <= maxFrames &&
    sequence.every(row => Array.isArray(row) && row.length === bands + 1 && row.every(Number.isFinite));
}

// Dynamic time warping. Skipping a frame carries a small cost, so speaking
// at a different speed is tolerated while syllable order still matters.
export function similarity(a, b) {
  if (!validSample(a) || !validSample(b)) return 0;
  let previous = new Float64Array(b.length + 1).fill(Infinity);
  previous[0] = 0;
  for (let i = 0; i < a.length; i++) {
    const current = new Float64Array(b.length + 1).fill(Infinity);
    for (let j = 0; j < b.length; j++) {
      let squared = 0;
      for (let k = 0; k < bands; k++) squared += (a[i][k] - b[j][k]) ** 2;
      const cost = Math.sqrt(squared) + 0.2 * Math.abs(a[i][bands] - b[j][bands]);
      current[j + 1] = Math.min(
        previous[j] + 2 * cost,
        previous[j + 1] + cost + 0.04,
        current[j] + cost + 0.04,
      );
    }
    previous = current;
  }
  return Math.exp(-previous[b.length] / (a.length + b.length));
}

function captureError(error) {
  if (error?.name === "AbortError") return error;
  const messages = {
    NotAllowedError: "麦克风权限未开启，请在浏览器的网站设置中允许录音。",
    SecurityError: "浏览器限制了麦克风访问，请在 localhost 或 HTTPS 下打开。",
    NotFoundError: "未找到可用麦克风，请连接设备后再试。",
    NotReadableError: "无法读取麦克风，请检查输入设备或关闭占用麦克风的应用。",
  };
  return messages[error?.name] ? new Error(messages[error.name]) : error;
}

export async function recordCommand({ signal, onReady, onLevel } = {}) {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  const media = globalThis.navigator?.mediaDevices;
  if (signal?.aborted) throw new DOMException("已取消录音", "AbortError");
  if (!Audio || !media?.getUserMedia || !globalThis.AudioWorkletNode)
    throw new Error("录音需要支持麦克风的浏览器，请通过 localhost 或 HTTPS 打开。");

  const ctx = new Audio();
  let stream, source, node, timeout, endedTrack;
  let closed = false;
  let interrupt;
  const interrupted = new Promise((_, reject) => { interrupt = reject; });
  const abort = () => interrupt(new DOMException("已取消录音", "AbortError"));
  const lostInput = () => interrupt(new Error("麦克风连接已中断，请重新录音。"));
  signal?.addEventListener("abort", abort, { once: true });
  const stopTracks = mediaStream => mediaStream?.getTracks().forEach(track => track.stop());

  try {
    // Request playback activation in the initiating user gesture. Permission
    // may arrive after cancellation, so a late stream also needs releasing.
    const ready = Promise.all([
      ctx.resume(),
      ctx.audioWorklet.addModule(import.meta.url),
      media.getUserMedia({ audio: { channelCount: 1, autoGainControl: false, noiseSuppression: true } })
        .then(acquired => {
          if (closed || signal?.aborted) stopTracks(acquired);
          else {
            stream = acquired;
            endedTrack = stream.getAudioTracks()[0];
            endedTrack?.addEventListener("ended", lostInput);
          }
        }),
    ]);
    await Promise.race([ready, interrupted]);
    source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, "echo-command-capture", { channelCount: 1 });
    const pcm = new Float32Array(Math.round(ctx.sampleRate * captureSeconds));
    let used = 0;
    const finished = new Promise(resolve => {
      node.port.onmessage = ({ data }) => {
        const count = Math.min(data.length, pcm.length - used);
        pcm.set(data.subarray(0, count), used);
        used += count;
        onLevel?.(estimateDb(rms(data)));
        if (used === pcm.length) resolve();
      };
    });
    node.onprocessorerror = lostInput;
    source.connect(node);
    node.connect(ctx.destination); // Worklet output is silent.
    onReady?.();
    timeout = setTimeout(() => interrupt(new Error("麦克风未及时返回声音，请检查设备后重试。")), 5500);
    await Promise.race([finished, interrupted]);
    return analyzeCommand(pcm, ctx.sampleRate);
  } catch (error) {
    throw captureError(error);
  } finally {
    closed = true;
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    endedTrack?.removeEventListener("ended", lostInput);
    stopTracks(stream);
    source?.disconnect();
    if (node) {
      node.port.onmessage = null;
      node.port.close();
      node.disconnect();
    }
    await ctx.close().catch(() => {});
  }
}
