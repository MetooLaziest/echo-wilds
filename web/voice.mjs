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

// The robot's microphone array belongs to the RK3588 voice board. The chest
// app delivers its PCM on this local origin while it holds a microphone lease.
async function captureRobot({ signal, onReady, onLevel, consume }) {
  const controller = new AbortController();
  const session = crypto.randomUUID();
  const sampleRate = 16000;
  const abort = () => controller.abort();
  const onHidden = () => { if (document.hidden) abort(); };
  if (signal?.aborted) throw new DOMException("已取消录音", "AbortError");
  signal?.addEventListener("abort", abort, { once: true });
  window.addEventListener("chestpause", abort);
  const headers = { "X-Echo-Session": session };
  async function request(action, timeout) {
    const timeoutSignal = AbortSignal.timeout(timeout);
    const requestSignal = action === "stop" ? timeoutSignal : AbortSignal.any([controller.signal, timeoutSignal]);
    let response;
    try {
      response = await fetch("/robot-mic/" + action, { headers, cache: "no-store", signal: requestSignal });
    } catch (error) {
      if (controller.signal.aborted) throw new DOMException("已取消录音", "AbortError");
      throw new Error("小方麦克风连接超时或已断开，请重新开启麦克风。");
    }
    if (response.status === 403) throw new Error("请在小方的应用权限中允许「回声原野」使用麦克风，再点开启。");
    if (response.status === 401) throw new Error("小方的语音服务尚未与游戏配对。");
    if (response.status === 409) throw new Error("小方麦克风正在使用中或本次监听已结束，请稍后重试。");
    if (!response.ok) throw new Error("未能连上小方的麦克风阵列，请检查机器人语音服务。");
    return response;
  }

  try {
    await request("start", 70000);
    // Android's permission dialog may temporarily obscure the WebView while
    // start is pending. Once permission is granted, hiding the game ends input.
    document.addEventListener("visibilitychange", onHidden);
    controller.signal.throwIfAborted();
    let handle;
    const finished = new Promise((resolve, reject) => { handle = consume(sampleRate, resolve, reject); });
    async function read() {
      let lastAudio = performance.now();
      let ready = false;
      while (!controller.signal.aborted) {
        const response = await request("poll", 5000);
        const bytes = new DataView(await response.arrayBuffer());
        controller.signal.throwIfAborted();
        if (bytes.byteLength % 2) throw new Error("小方麦克风的音频数据不完整，请重新开启麦克风。");
        if (bytes.byteLength) {
          if (!ready) {
            ready = true;
            onReady?.();
            controller.signal.throwIfAborted();
          }
          lastAudio = performance.now();
          // 20 ms blocks keep speech boundaries independent of HTTP packet size.
          for (let offset = 0; offset < bytes.byteLength; offset += 640) {
            const part = new Float32Array(Math.min(640, bytes.byteLength - offset) / 2);
            for (let i = 0; i < part.length; i++) part[i] = bytes.getInt16(offset + 2 * i, true) / 32768;
            const amplitude = rms(part);
            onLevel?.(estimateDb(amplitude));
            handle(part, amplitude, performance.now() - (bytes.byteLength - offset) / (2 * sampleRate) * 1000);
          }
        } else if (performance.now() - lastAudio > 5000) {
          throw new Error("小方麦克风阵列尚未返回声音，请重新开启麦克风。");
        }
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      controller.signal.throwIfAborted();
    }
    return await Promise.race([finished, read()]);
  } finally {
    abort();
    signal?.removeEventListener("abort", abort);
    window.removeEventListener("chestpause", abort);
    document.removeEventListener("visibilitychange", onHidden);
    // The bridge also expires abandoned sessions if an activity is killed.
    await request("stop", 4000).catch(() => {});
  }
}

let lastRobotCapture = Promise.resolve();
async function capture(options) {
  if (globalThis.location?.origin === "https://appassets.androidplatform.net") {
    const next = lastRobotCapture.then(() => captureRobot(options));
    lastRobotCapture = next.catch(() => {});
    return next;
  }
  const { signal, onReady, onLevel, consume } = options;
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
    let lastData = performance.now();
    const finished = new Promise((resolve, reject) => {
      const handle = consume(ctx.sampleRate, resolve, reject);
      node.port.onmessage = ({ data }) => {
        lastData = performance.now();
        const amplitude = rms(data);
        try {
          onLevel?.(estimateDb(amplitude));
          handle(data, amplitude, lastData - 1000 * data.length / ctx.sampleRate);
        } catch (error) {
          reject(error);
        }
      };
    });
    node.onprocessorerror = lostInput;
    source.connect(node);
    node.connect(ctx.destination); // Worklet output is silent.
    onReady?.();
    timeout = setInterval(() => {
      if (performance.now() - lastData > 5000) lostInput();
    }, 1500);
    return await Promise.race([finished, interrupted]);
  } catch (error) {
    throw captureError(error);
  } finally {
    closed = true;
    clearInterval(timeout);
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

export function recordCommand({ signal, onReady, onLevel } = {}) {
  return capture({
    signal, onReady, onLevel,
    consume(sampleRate, resolve) {
      const pcm = new Float32Array(Math.round(sampleRate * captureSeconds));
      let used = 0;
      return data => {
        if (used === pcm.length) return;
        const count = Math.min(data.length, pcm.length - used);
        pcm.set(data.subarray(0, count), used);
        used += count;
        if (used === pcm.length) resolve(analyzeCommand(pcm, sampleRate));
      };
    },
  });
}

// A short pre-roll keeps initial consonants. Pauses within a word do not end
// it: the speaker must pause for at least 360 ms before the next command.
export function segmentSpeech(sampleRate, { onSpeech, onAudio, onMiss }) {
  const preRoll = [];
  let chunks = [], length = 0, voiced = 0, quiet = 0, noise = 0.001;
  let waitForGap = false;
  function reset() {
    preRoll.length = 0;
    chunks = [];
    length = voiced = quiet = 0;
  }
  return (data, amplitude = rms(data), at = performance.now()) => {
    const threshold = Math.max(0.0035, noise * (chunks.length ? 2 : 3.2));
    const loud = amplitude >= threshold;
    if (waitForGap) {
      quiet = loud ? 0 : quiet + data.length;
      if (quiet >= sampleRate * 0.36) { waitForGap = false; reset(); }
      return;
    }
    if (!chunks.length) {
      if (!loud) {
        preRoll.push(data);
        if (preRoll.length > 3) preRoll.shift();
        noise += 0.04 * (amplitude - noise);
        return;
      }
      onSpeech?.(at);
      chunks = [...preRoll];
      length = chunks.reduce((n, chunk) => n + chunk.length, 0);
    }
    chunks.push(data);
    length += data.length;
    if (loud) { voiced += data.length; quiet = 0; }
    else quiet += data.length;
    if (quiet >= sampleRate * 0.36) {
      if (voiced >= sampleRate * 0.12) {
        const pcm = new Float32Array(length);
        let offset = 0;
        for (const chunk of chunks) { pcm.set(chunk, offset); offset += chunk.length; }
        onAudio(pcm);
      } else onMiss?.("声音太短，请完整说出口令。");
      reset();
    } else if (length >= sampleRate * 3.5) {
      // A steady fan can start a false segment before a quiet ambient floor
      // is known. Re-estimate from the tail so normal room noise can re-arm
      // the listener even if the microphone never reaches digital silence.
      const tail = chunks.slice(-12).map(chunk => rms(chunk)).sort((a, b) => a - b);
      noise = Math.min(0.035, Math.max(noise, tail[Math.floor(tail.length / 4)]));
      reset();
      waitForGap = true;
      onMiss?.("请停顿半秒，再说一句简短的口令。");
    }
  };
}

/** Resolves when onRecord returns false, or rejects on abort/device failure. */
export function listenCommands({ signal, onStatus, onLevel, onRecord, onMiss }) {
  return capture({
    signal, onLevel, onReady: () => onStatus?.("listening"),
    consume(sampleRate, resolve, reject) {
      let processing = false, onset;
      const handle = segmentSpeech(sampleRate, {
        onSpeech: at => { onset = at; onStatus?.("speech", at); },
        onMiss: text => { onMiss?.(text); onStatus?.("listening"); },
        onAudio(pcm) {
          let result;
          try { result = analyzeCommand(pcm, sampleRate); }
          catch (error) { onMiss?.(error.message); onStatus?.("listening"); return; }
          processing = true;
          onStatus?.("processing");
          Promise.resolve().then(() => {
            if (signal?.aborted) return false;
            return onRecord({...result, onset});
          }).then(keepGoing => {
            if (keepGoing === false) { resolve(); return; }
            processing = false;
            if (!signal?.aborted) onStatus?.("listening");
          }, reject);
        },
      });
      return (data, amplitude, at) => {
        if (!processing && !signal?.aborted) handle(data, amplitude, at);
      };
    },
  });
}
