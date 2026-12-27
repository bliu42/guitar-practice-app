// Web Audio Engine: Precision Metronome, Synthesized Drum Grooves,
// Speed Trainer, Karplus-Strong Acoustic Guitar Pluck & Backing Tracks.

let sharedCtx = null;

export function getAudioContext() {
  if (!sharedCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

// Unlock Web Audio on iPad/iOS Safari at the very first user gesture
let iosAudioUnlocked = false;
export function unlockIosAudio() {
  if (iosAudioUnlocked) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
    const src = ctx.createBufferSource();
    src.buffer = silent;
    src.connect(ctx.destination);
    src.start(0);
    if (ctx.state === 'running') iosAudioUnlocked = true;
  } catch {}
}

// ==========================================
// Karplus-Strong Acoustic Guitar Synthesizer
// ==========================================

let cachedMasterGain = null;

function getMasterGain(ctx) {
  if (!cachedMasterGain || cachedMasterGain.context !== ctx) {
    cachedMasterGain = ctx.createGain();
    cachedMasterGain.gain.value = 0.85;
    cachedMasterGain.connect(ctx.destination);
  }
  return cachedMasterGain;
}

export function playPluck(freq, duration = 1.6, volume = 0.42, when = null) {
  const ctx = getAudioContext();
  if (!ctx || !freq || freq < 40) return;

  const sampleRate = ctx.sampleRate;
  const totalSamples = Math.max(256, Math.floor(sampleRate * duration));
  const buffer = ctx.createBuffer(1, totalSamples, sampleRate);
  const data = buffer.getChannelData(0);

  const period = Math.max(2, Math.round(sampleRate / freq));
  const ring = new Float32Array(period);

  // Softened noise burst simulating warm acoustic pick attack
  let prevNoise = 0;
  for (let i = 0; i < period; i++) {
    const white = Math.random() * 2 - 1;
    ring[i] = 0.65 * white + 0.35 * prevNoise;
    prevNoise = white;
  }

  // Lower strings sustain slightly brighter; high strings decay smoothly
  const damping = freq < 160 ? 0.9962 : (freq < 300 ? 0.9945 : 0.9915);
  let idx = 0;
  let last = 0;
  for (let i = 0; i < totalSamples; i++) {
    const cur = ring[idx];
    const next = ring[(idx + 1) % period];
    const filtered = damping * 0.5 * (cur + next);
    ring[idx] = filtered;
    // Slight body smoothing
    const outSample = 0.78 * cur + 0.22 * last;
    last = outSample;
    data[i] = outSample;
    idx = (idx + 1) % period;
  }

  const src = ctx.createBufferSource();
  src.buffer = buffer;

  const gain = ctx.createGain();
  const startTime = when ?? ctx.currentTime;
  gain.gain.setValueAtTime(volume, startTime);
  gain.gain.setValueAtTime(volume, startTime + duration * 0.65);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

  // Subtle acoustic body warmth filter
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.min(4800, freq * 12);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(getMasterGain(ctx));
  src.start(startTime);
}

export function playChordStrum(freqs, direction = 'down', spreadSec = 0.024, volume = 0.26) {
  const ctx = getAudioContext();
  if (!ctx || !freqs.length) return;
  const ordered = direction === 'up' ? [...freqs].reverse() : freqs;
  const now = ctx.currentTime + 0.01;
  ordered.forEach((f, i) => {
    if (f && f > 40) {
      playPluck(f, 1.9, volume, now + i * spreadSec);
    }
  });
}

// ==========================================
// Synthesized Drum & Metronome Voices
// ==========================================

let cachedNoiseBuffer = null;

function getNoiseBuffer(ctx) {
  if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuffer;
  }
  const len = Math.floor(ctx.sampleRate * 0.4);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  cachedNoiseBuffer = buf;
  return buf;
}

function playClick(ctx, time, accentLevel, masterVol) {
  // accentLevel: 3=high, 2=mid, 1=low/sub, 0=mute
  if (accentLevel <= 0) return;
  const freq = accentLevel === 3 ? 1550 : (accentLevel === 2 ? 1050 : 780);
  const vol = (accentLevel === 3 ? 0.55 : (accentLevel === 2 ? 0.36 : 0.18)) * masterVol;

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, time);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.55, time + 0.035);

  gain.gain.setValueAtTime(vol, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.048);

  osc.connect(gain);
  gain.connect(getMasterGain(ctx));
  osc.start(time);
  osc.stop(time + 0.055);
}

function playKick(ctx, time, vel, masterVol) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(145, time);
  osc.frequency.exponentialRampToValueAtTime(48, time + 0.11);

  gain.gain.setValueAtTime(0.75 * vel * masterVol, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);

  osc.connect(gain);
  gain.connect(getMasterGain(ctx));
  osc.start(time);
  osc.stop(time + 0.25);
}

function playSnare(ctx, time, vel, masterVol) {
  // Noise crack
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1850;
  bp.Q.value = 0.7;

  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.42 * vel * masterVol, time);
  nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
  noise.connect(bp);
  bp.connect(nGain);
  nGain.connect(getMasterGain(ctx));
  noise.start(time);
  noise.stop(time + 0.18);

  // Drum body
  const osc = ctx.createOscillator();
  const oGain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(210, time);
  osc.frequency.exponentialRampToValueAtTime(115, time + 0.06);
  oGain.gain.setValueAtTime(0.28 * vel * masterVol, time);
  oGain.gain.exponentialRampToValueAtTime(0.001, time + 0.085);
  osc.connect(oGain);
  oGain.connect(getMasterGain(ctx));
  osc.start(time);
  osc.stop(time + 0.095);
}

function playHiHat(ctx, time, vel, masterVol, open = false) {
  const noise = ctx.createBufferSource();
  noise.buffer = getNoiseBuffer(ctx);
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = open ? 6200 : 7800;

  const gain = ctx.createGain();
  const dur = open ? 0.18 : 0.045;
  gain.gain.setValueAtTime(0.18 * vel * masterVol, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

  noise.connect(hp);
  hp.connect(gain);
  gain.connect(getMasterGain(ctx));
  noise.start(time);
  noise.stop(time + dur + 0.02);
}

function playBassNote(ctx, time, freq, dur, masterVol) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(freq, time);
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(360, time);
  filter.frequency.exponentialRampToValueAtTime(170, time + dur * 0.8);

  gain.gain.setValueAtTime(0.2 * masterVol, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(getMasterGain(ctx));
  osc.start(time);
  osc.stop(time + dur + 0.02);
}

// ==========================================
// 7 Drum Groove Presets (16 steps per 4/4 bar)
// ==========================================

export const GROOVE_PRESETS = [
  { id: 'click', name: '标准节拍器', short: '节拍器', steps: 16 },
  {
    id: 'rock8',
    name: '摇滚 8 分律动 (Zombie/蓝莲花)',
    short: '摇滚 8 分',
    steps: 16,
    kick:  [1,0,0,0, 0,0,0,0, 1,0,1,0, 0,0,0,0],
    snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
    hat:   [1,0,0.7,0, 1,0,0.7,0, 1,0,0.7,0, 1,0,0.7,0]
  },
  {
    id: 'garage',
    name: '车库四四拍 (Seven Nation Army)',
    short: '车库四拍',
    steps: 16,
    kick:  [1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0],
    snare: [0,0,0,0, 0.9,0,0,0, 0,0,0,0, 0.9,0,0,0],
    hat:   [0.7,0,0.5,0, 0.7,0,0.5,0, 0.7,0,0.5,0, 0.7,0,0.5,0]
  },
  {
    id: 'grunge16',
    name: 'Grunge 16 分推进 (Teen Spirit)',
    short: 'Grunge',
    steps: 16,
    kick:  [1,0,0,0.6, 0,0,0,0, 1,0,0.9,0, 0,0,0.5,0],
    snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
    hat:   [1,0.4,0.8,0.4, 1,0.4,0.8,0.4, 1,0.4,0.8,0.4, 1,0.4,0.8,0.4],
    openHat: [0,0,0,0, 0,0,0,0, 0,0,0,0, 0,0,1,0]
  },
  {
    id: 'britpop',
    name: '英伦切分 (Wonderwall)',
    short: '英伦切分',
    steps: 16,
    kick:  [1,0,0,0, 0,0,0.8,0, 0,0,1,0, 0,0,0,0],
    snare: [0,0,0,0, 1,0,0,0.4, 0,0,0,0, 1,0,0,0],
    hat:   [0.9,0,0.6,0, 0.9,0,0.7,0.5, 0.9,0,0.6,0, 0.9,0,0.7,0.5]
  },
  {
    id: 'punk',
    name: '朋克下拨推进 (Boulevard)',
    short: '朋克推进',
    steps: 16,
    kick:  [1,0,1,0, 0,0,0,0, 1,0,1,0, 0,0,0,0],
    snare: [0,0,0,0, 1,0,0,0, 0,0,0,0, 1,0,0,0],
    hat:   [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,0]
  },
  {
    id: 'blues',
    name: '布鲁斯 Shuffle (12 小节 Jam)',
    short: '布鲁斯',
    steps: 12,
    kick:  [1,0,0, 0,0,0, 1,0,0, 0,0,0],
    snare: [0,0,0, 1,0,0, 0,0,0, 1,0,0],
    hat:   [1,0,0.65, 1,0,0.65, 1,0,0.65, 1,0,0.65]
  }
];

// ==========================================
// Backing Track Chord Progressions
// ==========================================

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

const CHORD_VOICINGS = {
  A:  { bass: 45, tones: [57, 61, 64] },
  A7: { bass: 45, tones: [55, 61, 64] },
  Am: { bass: 45, tones: [57, 60, 64] },
  Bb: { bass: 46, tones: [58, 62, 65] },
  C:  { bass: 48, tones: [55, 60, 64] },
  D:  { bass: 50, tones: [57, 62, 66] },
  D7: { bass: 50, tones: [57, 60, 66] },
  Dm: { bass: 50, tones: [57, 62, 65] },
  E:  { bass: 40, tones: [52, 56, 59] },
  E7: { bass: 40, tones: [52, 56, 62] },
  Em: { bass: 40, tones: [52, 55, 59] },
  F:  { bass: 41, tones: [53, 57, 60] },
  G:  { bass: 43, tones: [55, 59, 62] }
};

export const BACKING_TRACKS = [
  {
    id: 'none',
    name: '关闭伴奏',
    chords: [],
    bpm: 80,
    groove: 'rock8'
  },
  {
    id: 'am_jam',
    name: 'Am 摇滚即兴 (Am-F-C-G)',
    chords: ['Am', 'F', 'C', 'G'],
    bpm: 80,
    groove: 'rock8'
  },
  {
    id: 'em_rock',
    name: 'Em 抒情摇滚 (Em-C-G-D)',
    chords: ['Em', 'C', 'G', 'D'],
    bpm: 84,
    groove: 'rock8'
  },
  {
    id: 'blues_a',
    name: '12 小节布鲁斯 (A 调)',
    chords: ['A7', 'A7', 'A7', 'A7', 'D7', 'D7', 'A7', 'A7', 'E7', 'D7', 'A7', 'E7'],
    bpm: 88,
    groove: 'blues'
  },
  {
    id: 'pop_f',
    name: 'F 调流行摇滚 (F-C-Dm-Bb)',
    chords: ['F', 'C', 'Dm', 'Bb'],
    bpm: 72,
    groove: 'rock8'
  }
];

// ==========================================
// Main Scheduler Engine
// ==========================================

export class MetronomeEngine {
  constructor() {
    this.bpm = 72;
    this.beatsPerBar = 4;
    this.subdivision = 1; // 1=quarter, 2=eighth, 4=sixteenth, 3=triplet
    this.grooveId = 'click';
    this.backingTrackId = 'none';
    this.volume = 0.8;
    this.accents = [3, 2, 2, 2]; // per beat
    this.isPlaying = false;

    // Speed trainer
    this.trainerEnabled = false;
    this.trainerStep = 4;
    this.trainerEveryBars = 4;
    this.trainerMaxBpm = 140;

    // Scheduling state
    this._timerId = null;
    this._nextNoteTime = 0;
    this._stepIndex = 0;
    this._barCount = 0;
    this._tapTimes = [];

    // Callbacks
    this.onStep = null;
    this.onBpmChange = null;
    this.onChordChange = null;
  }

  setBpm(val) {
    const clamped = Math.max(30, Math.min(240, Math.round(Number(val) || 60)));
    this.bpm = clamped;
    if (this.onBpmChange) this.onBpmChange(this.bpm);
    return this.bpm;
  }

  nudgeBpm(delta) {
    return this.setBpm(this.bpm + delta);
  }

  setTimeSignature(beats) {
    this.beatsPerBar = beats;
    if (beats === 3) this.accents = [3, 2, 2];
    else if (beats === 6) this.accents = [3, 1, 1, 2, 1, 1];
    else this.accents = [3, 2, 2, 2];
    this._stepIndex = 0;
  }

  setSubdivision(sub) {
    this.subdivision = Number(sub) || 1;
    this._stepIndex = 0;
  }

  setGroove(id) {
    this.grooveId = id;
    if (id === 'blues') {
      this.beatsPerBar = 4;
      this.subdivision = 3;
    }
    this._stepIndex = 0;
  }

  setBackingTrack(id) {
    this.backingTrackId = id;
    const preset = BACKING_TRACKS.find((t) => t.id === id);
    if (preset && preset.id !== 'none') {
      this.setGroove(preset.groove);
      this.setBpm(preset.bpm);
    } else if (this.onChordChange) {
      this.onChordChange('');
    }
  }

  tapTempo() {
    const now = performance.now();
    if (this._tapTimes.length && now - this._tapTimes[this._tapTimes.length - 1] > 2200) {
      this._tapTimes = [];
    }
    this._tapTimes.push(now);
    if (this._tapTimes.length > 5) this._tapTimes.shift();
    if (this._tapTimes.length >= 2) {
      let sum = 0;
      for (let i = 1; i < this._tapTimes.length; i++) {
        sum += this._tapTimes[i] - this._tapTimes[i - 1];
      }
      const avgMs = sum / (this._tapTimes.length - 1);
      return this.setBpm(60000 / avgMs);
    }
    return this.bpm;
  }

  toggle() {
    if (this.isPlaying) {
      this.stop();
      return false;
    }
    this.start();
    return true;
  }

  start() {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (this.isPlaying) return;
    this.isPlaying = true;
    this._stepIndex = 0;
    this._barCount = 0;
    this._nextNoteTime = ctx.currentTime + 0.06;
    this._timerId = setInterval(() => this._scheduler(), 25);
  }

  stop() {
    this.isPlaying = false;
    if (this._timerId) {
      clearInterval(this._timerId);
      this._timerId = null;
    }
    if (this.onChordChange) this.onChordChange('');
  }

  _getActiveResolution() {
    if (this.grooveId !== 'click') {
      const g = GROOVE_PRESETS.find((x) => x.id === this.grooveId);
      if (g) {
        return g.steps === 12 ? 3 : 4; // triplet or 16th resolution
      }
    }
    return this.subdivision;
  }

  _scheduler() {
    const ctx = getAudioContext();
    if (!ctx || !this.isPlaying) return;
    const scheduleAheadTime = 0.11;

    while (this._nextNoteTime < ctx.currentTime + scheduleAheadTime) {
      const res = this._getActiveResolution();
      const totalSteps = this.beatsPerBar * res;
      const stepInBar = this._stepIndex % totalSteps;
      const beat = Math.floor(stepInBar / res);
      const sub = stepInBar % res;

      if (stepInBar === 0 && this._stepIndex > 0) {
        this._barCount += 1;
        // Speed trainer auto-increment every N bars
        if (this.trainerEnabled && this._barCount > 0 && this._barCount % this.trainerEveryBars === 0) {
          if (this.bpm < this.trainerMaxBpm) {
            const nextBpm = Math.min(this.trainerMaxBpm, this.bpm + this.trainerStep);
            this.setBpm(nextBpm);
          }
        }
      }

      this._scheduleSound(ctx, this._nextNoteTime, beat, sub, stepInBar, totalSteps, this._barCount);

      const delayMs = Math.max(0, (this._nextNoteTime - ctx.currentTime) * 1000);
      const currentBar = this._barCount + 1;
      const isDownbeat = stepInBar === 0;
      const activeChord = this._getCurrentChordName(this._barCount);

      setTimeout(() => {
        if (!this.isPlaying) return;
        if (this.onStep) {
          this.onStep({
            beat,
            sub,
            bar: currentBar,
            isDownbeat,
            bpm: this.bpm,
            fourBarMark: currentBar > 1 && isDownbeat && (currentBar - 1) % 4 === 0
          });
        }
        if (isDownbeat && this.onChordChange) {
          this.onChordChange(activeChord);
        }
      }, delayMs);

      const secondsPerBeat = 60.0 / this.bpm;
      this._nextNoteTime += secondsPerBeat / res;
      this._stepIndex += 1;
    }
  }

  _getCurrentChordName(barIndex) {
    const track = BACKING_TRACKS.find((t) => t.id === this.backingTrackId);
    if (!track || !track.chords.length) return '';
    return track.chords[barIndex % track.chords.length];
  }

  _scheduleSound(ctx, time, beat, sub, stepInBar, totalSteps, barIndex) {
    if (this.grooveId === 'click') {
      const level = sub === 0 ? (this.accents[beat] ?? 2) : 1;
      playClick(ctx, time, level, this.volume);
    } else {
      const preset = GROOVE_PRESETS.find((g) => g.id === this.grooveId);
      if (preset && preset.kick) {
        const idx = stepInBar % preset.steps;
        if (preset.kick[idx] > 0) playKick(ctx, time, preset.kick[idx], this.volume);
        if (preset.snare[idx] > 0) playSnare(ctx, time, preset.snare[idx], this.volume);
        const isOpen = preset.openHat && preset.openHat[idx] > 0;
        if (preset.hat[idx] > 0) playHiHat(ctx, time, preset.hat[idx], this.volume, isOpen);
      }
    }

    // Backing track synthesis
    const track = BACKING_TRACKS.find((t) => t.id === this.backingTrackId);
    if (track && track.chords.length > 0) {
      const chordName = track.chords[barIndex % track.chords.length];
      const voicing = CHORD_VOICINGS[chordName];
      if (voicing) {
        const beatLen = 60 / this.bpm;
        if (sub === 0 && (beat === 0 || beat === 2)) {
          playBassNote(ctx, time, midiToFreq(voicing.bass), beatLen * 1.4, this.volume);
        } else if (sub === 0 && beat === 3 && barIndex % 2 === 1) {
          playBassNote(ctx, time, midiToFreq(voicing.bass + 7), beatLen * 0.75, this.volume * 0.7);
        }
        if (sub === 0 && beat === 0) {
          voicing.tones.forEach((m, i) => {
            playPluck(midiToFreq(m), beatLen * 2.2, 0.14 * this.volume, time + i * 0.018);
          });
        } else if (sub === 0 && beat === 2) {
          voicing.tones.forEach((m, i) => {
            playPluck(midiToFreq(m), beatLen * 1.6, 0.1 * this.volume, time + i * 0.015);
          });
        }
      }
    }
  }
}
