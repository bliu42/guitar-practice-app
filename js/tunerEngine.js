// Real-Time Microphone Chromatic Guitar Tuner using Normalized Autocorrelation

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const STANDARD_STRING_MIDIS = [40, 45, 50, 55, 59, 64]; // E2, A2, D3, G3, B3, E4
export const STRING_LABELS = ['6弦', '5弦', '4弦', '3弦', '2弦', '1弦'];

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function freqToNoteInfo(freq, capo = 0) {
  const exactMidi = 69 + 12 * Math.log2(freq / 440);
  const nearestMidi = Math.round(exactMidi);
  const cents = Math.round((exactMidi - nearestMidi) * 100);
  const name = NOTE_NAMES[((nearestMidi % 12) + 12) % 12];
  const octave = Math.floor(nearestMidi / 12) - 1;

  // Closest target guitar string accounting for capo
  let bestStringIdx = 0;
  let bestDiff = Infinity;
  let bestTargetMidi = 40;
  STANDARD_STRING_MIDIS.forEach((m, idx) => {
    const target = m + capo;
    const diff = Math.abs(exactMidi - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestStringIdx = idx;
      bestTargetMidi = target;
    }
  });

  const stringCents = Math.round((exactMidi - bestTargetMidi) * 100);

  return {
    freq,
    midi: nearestMidi,
    name,
    octave,
    fullName: `${name}${octave}`,
    cents,
    targetStringIdx: bestStringIdx,
    targetStringLabel: STRING_LABELS[bestStringIdx],
    targetMidi: bestTargetMidi,
    targetFreq: midiToFreq(bestTargetMidi),
    stringCents
  };
}

export function detectPitch(buffer, sampleRate) {
  const size = buffer.length;
  let rms = 0;
  for (let i = 0; i < size; i++) {
    rms += buffer[i] * buffer[i];
  }
  rms = Math.sqrt(rms / size);
  if (rms < 0.011) return null; // silence gate

  // Guitar frequency range: 65 Hz (C2) to 1050 Hz (C6)
  const minLag = Math.floor(sampleRate / 1050);
  const maxLag = Math.min(Math.floor(sampleRate / 65), Math.floor(size / 2));

  // Trim quiet edges for cleaner correlation
  const corrLen = size - maxLag;
  const nsdf = new Float32Array(maxLag + 1);
  let bestLag = -1;
  let bestVal = -1;

  // Normalized Square Difference Function (McLeod-inspired, super steady for acoustic guitar)
  let foundPositive = false;
  let localPeakLag = -1;
  let localPeakVal = -1;
  const peaks = [];

  for (let lag = minLag; lag <= maxLag; lag++) {
    let acf = 0;
    let energy = 0;
    for (let i = 0; i < corrLen; i++) {
      const a = buffer[i];
      const b = buffer[i + lag];
      acf += a * b;
      energy += a * a + b * b;
    }
    const val = energy > 0 ? (2 * acf) / energy : 0;
    nsdf[lag] = val;

    if (val > 0) {
      foundPositive = true;
      if (val > localPeakVal) {
        localPeakVal = val;
        localPeakLag = lag;
      }
    } else if (foundPositive) {
      if (localPeakLag !== -1 && localPeakVal > 0.5) {
        peaks.push({ lag: localPeakLag, val: localPeakVal });
      }
      foundPositive = false;
      localPeakLag = -1;
      localPeakVal = -1;
    }
  }
  if (foundPositive && localPeakLag !== -1 && localPeakVal > 0.5) {
    peaks.push({ lag: localPeakLag, val: localPeakVal });
  }

  if (!peaks.length) return null;

  // Choose the first strong peak above 88% of global maximum to avoid octave errors
  const maxPeakVal = Math.max(...peaks.map((p) => p.val));
  if (maxPeakVal < 0.72) return null;

  const threshold = maxPeakVal * 0.88;
  const chosen = peaks.find((p) => p.val >= threshold) || peaks[0];
  bestLag = chosen.lag;
  bestVal = chosen.val;

  // Parabolic interpolation for sub-sample precision
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const y0 = nsdf[bestLag - 1];
    const y1 = nsdf[bestLag];
    const y2 = nsdf[bestLag + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-6) {
      refinedLag = bestLag + (y0 - y2) / denom;
    }
  }

  const freq = sampleRate / refinedLag;
  if (!Number.isFinite(freq) || freq < 65 || freq > 1050) return null;
  return { freq, clarity: bestVal, rms };
}

export class TunerEngine {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.analyser = null;
    this.buffer = null;
    this.rafId = null;
    this.isRunning = false;
    this.capo = 0;
    this._history = [];
    this.onReading = null;
    this.onStatus = null;
  }

  async start() {
    if (this.isRunning) return true;
    if (!window.isSecureContext) {
      if (this.onStatus) this.onStatus('error', '当前为局域网 HTTP 连接（如 iPad），浏览器限制网页调用麦克风。请点击右侧六弦「试听」用标准原声耳听调音！');
      return false;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (this.onStatus) this.onStatus('error', '当前浏览器不支持麦克风采集，请使用右侧标准音拨弦耳听调音。');
      return false;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      const source = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      this.buffer = new Float32Array(this.analyser.fftSize);
      source.connect(this.analyser);
      this.isRunning = true;
      this._history = [];
      if (this.onStatus) this.onStatus('listening', '正在监听琴弦音高...');
      this._loop();
      return true;
    } catch (err) {
      const msg = err?.name === 'NotAllowedError'
        ? '麦克风权限被拒绝，请在浏览器地址栏允许访问，或点击下方琴弦听标准音调音。'
        : '无法开启麦克风，请检查设备连接，或点击下方琴弦听标准音调音。';
      if (this.onStatus) this.onStatus('error', msg);
      return false;
    }
  }

  stop() {
    this.isRunning = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    if (this.onStatus) this.onStatus('idle', '已停止监听');
  }

  _loop() {
    if (!this.isRunning) return;
    this.analyser.getFloatTimeDomainData(this.buffer);
    const result = detectPitch(this.buffer, this.ctx.sampleRate);

    if (result) {
      this._history.push(result.freq);
      if (this._history.length > 5) this._history.shift();
      const sorted = [...this._history].sort((a, b) => a - b);
      const medianFreq = sorted[Math.floor(sorted.length / 2)];
      const info = freqToNoteInfo(medianFreq, this.capo);
      if (this.onReading) this.onReading({ ...info, clarity: result.clarity, rms: result.rms });
    } else if (this.onReading) {
      this.onReading(null);
    }

    this.rafId = requestAnimationFrame(() => this._loop());
  }
}
