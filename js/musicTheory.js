// Music Theory, Fretboard Geometry, Chord Library, Capo Transposer,
// CAGED System, Pentatonic/Blues Scales & Guzheng/Piano/Cello Transfer Hints.

export const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_NAMES_FLAT  = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const NATURAL_PCS = new Set([0, 2, 4, 5, 7, 9, 11]); // C D E F G A B

// 6th string (thickest E2) -> 1st string (thinnest E4)
export const GUITAR_STRINGS = [
  { idx: 0, number: 6, label: '6弦 E', short: '6E', midi: 40, openName: 'E' },
  { idx: 1, number: 5, label: '5弦 A', short: '5A', midi: 45, openName: 'A' },
  { idx: 2, number: 4, label: '4弦 D', short: '4D', midi: 50, openName: 'D' },
  { idx: 3, number: 3, label: '3弦 G', short: '3G', midi: 55, openName: 'G' },
  { idx: 4, number: 2, label: '2弦 B', short: '2B', midi: 59, openName: 'B' },
  { idx: 5, number: 1, label: '1弦 e', short: '1e', midi: 64, openName: 'E' }
];

export const ROOT_LIST = [
  { name: 'C', pc: 0 },
  { name: 'Db/C#', pc: 1 },
  { name: 'D', pc: 2 },
  { name: 'Eb', pc: 3 },
  { name: 'E', pc: 4 },
  { name: 'F', pc: 5 },
  { name: 'F#', pc: 6 },
  { name: 'G', pc: 7 },
  { name: 'Ab', pc: 8 },
  { name: 'A', pc: 9 },
  { name: 'Bb', pc: 10 },
  { name: 'B', pc: 11 }
];

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function notePcToName(pc, preferFlat = false) {
  const n = ((pc % 12) + 12) % 12;
  return preferFlat ? NOTE_NAMES_FLAT[n] : NOTE_NAMES_SHARP[n];
}

export function nameToPc(name) {
  const clean = String(name || '').trim().replace(/m.*|maj.*|7.*|sus.*|add.*|5|6|\/.*/g, '');
  const idxS = NOTE_NAMES_SHARP.indexOf(clean);
  if (idxS >= 0) return idxS;
  const idxF = NOTE_NAMES_FLAT.indexOf(clean);
  if (idxF >= 0) return idxF;
  return 0;
}

export function getFretMidi(stringIdx, fret) {
  return GUITAR_STRINGS[stringIdx].midi + fret;
}

export function getFretNoteInfo(stringIdx, fret, preferFlat = false) {
  const midi = getFretMidi(stringIdx, fret);
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const name = notePcToName(pc, preferFlat);
  const isNatural = NATURAL_PCS.has(pc);
  return {
    stringIdx,
    stringNumber: GUITAR_STRINGS[stringIdx].number,
    fret,
    midi,
    pc,
    octave,
    name,
    fullName: `${name}${octave}`,
    freq: midiToFreq(midi),
    isNatural
  };
}

// Bridge user's Piano / Cello / Guzheng intuition
export function getCrossInstrumentHint(midi) {
  const pc = ((midi % 12) + 12) % 12;
  const noteName = NOTE_NAMES_SHARP[pc];
  const octave = Math.floor(midi / 12) - 1;
  const pianoKey = midi === 60 ? '中央 C4' : (midi < 60 ? `中央 C 低 ${60 - midi} 半音（${noteName}${octave}）` : `中央 C 高 ${midi - 60} 半音（${noteName}${octave}）`);

  let celloHint = '大提琴常用音域之上（需拇指把位）';
  if (midi < 36) celloHint = '低于大提琴最低 C2 弦';
  else if (midi <= 42) celloHint = `大提琴 C2 弦把位区`;
  else if (midi <= 49) celloHint = `大提琴 G2 弦把位区`;
  else if (midi <= 56) celloHint = `大提琴 D3 弦把位区`;
  else if (midi <= 67) celloHint = `大提琴 A3 弦第一~四把位区`;

  const jianpuMap = { 0: '1 (Do)', 2: '2 (Re)', 4: '3 (Mi)', 5: '4 (Fa)', 7: '5 (Sol)', 9: '6 (La)', 11: '7 (Si)' };
  const guzheng = jianpuMap[pc] ? `C 调宫/羽体系约对应 ${jianpuMap[pc]}` : `变化音 / 滑音或按弦可得`;

  return { pianoKey, celloHint, guzheng };
}

// Octave Shape Finder (highlighting 3->2 major third +1 fret shift)
export function findOctavePositions(stringIdx, fret, maxFret = 15) {
  const base = getFretNoteInfo(stringIdx, fret);
  const matches = [];
  for (let s = 0; s < 6; s++) {
    for (let f = 0; f <= maxFret; f++) {
      if (s === stringIdx && f === fret) continue;
      const info = getFretNoteInfo(s, f);
      if (info.pc === base.pc) {
        const crossed3to2 = (Math.min(stringIdx, s) <= 3 && Math.max(stringIdx, s) >= 4);
        const isDirectOctaveShape =
          (stringIdx === 0 && s === 2 && f === fret + 2) ||
          (stringIdx === 1 && s === 3 && f === fret + 2) ||
          (stringIdx === 2 && s === 4 && f === fret + 3) ||
          (stringIdx === 3 && s === 5 && f === fret + 3) ||
          (s === 0 && stringIdx === 2 && fret === f + 2) ||
          (s === 1 && stringIdx === 3 && fret === f + 2) ||
          (s === 2 && stringIdx === 4 && fret === f + 3) ||
          (s === 3 && stringIdx === 5 && fret === f + 3);
        matches.push({
          ...info,
          isDirectOctaveShape,
          crossed3to2,
          hint: isDirectOctaveShape
            ? (crossed3to2 ? '八度指型 (+3品，跨3→2弦)' : '八度指型 (+2品，跨1弦)')
            : (info.midi === base.midi ? '同音异弦位置' : '同名音')
        });
      }
    }
  }
  return { base, matches };
}

// ==========================================
// Chord Library (All 8 Plan Songs + Core Barre/Power Chords)
// frets: [6th, 5th, 4th, 3rd, 2nd, 1st] (-1 = mute 'x', 0 = open)
// ==========================================

export const CHORD_LIBRARY = [
  // Open & Song Signature Chords
  { name: 'Em',     category: 'open',  baseFret: 1, frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0], songs: 'Zombie / 蓝莲花 / Boulevard', tip: '摇滚最入门小三和弦，食指中指或中指无名指立起。' },
  { name: 'C',      category: 'open',  baseFret: 1, frets: [-1, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0], songs: 'Zombie / 蓝莲花 / 海阔天空', tip: '扫弦注意保护 6 弦不轰鸣。' },
  { name: 'G',      category: 'open',  baseFret: 1, frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, 0, 0, 0, 4], songs: 'Zombie / 蓝莲花 / Wonderwall', tip: '摇滚四和弦支柱，Wonderwall 版可再加按 2 弦 3 品。' },
  { name: 'D',      category: 'open',  baseFret: 1, frets: [-1, -1, 0, 2, 3, 2], fingers: [0, 0, 0, 1, 3, 2], songs: 'Zombie / 蓝莲花 / Boulevard', tip: '避免扫响 6/5 弦，重点突出 4–1 弦明亮三和弦。' },
  { name: 'Cmaj7',  category: 'open',  baseFret: 1, frets: [-1, 3, 2, 0, 0, 0], fingers: [0, 3, 2, 0, 0, 0], songs: 'Zombie 原味指型', tip: '放开 C 和弦食指，立刻获得空灵摇滚色彩！' },
  { name: 'G6',     category: 'open',  baseFret: 1, frets: [3, 2, 0, 0, 0, 0], fingers: [2, 1, 0, 0, 0, 0], songs: 'Zombie 原味指型', tip: '保留 1/2 弦空弦持续共鸣，切换丝滑。' },
  { name: 'D/F#',   category: 'open',  baseFret: 1, frets: [2, 0, 0, 2, 3, 0], fingers: [1, 0, 0, 2, 3, 0], songs: 'Zombie 原味指型', tip: '6 弦 2 品 F# 做低音下行过渡（G→F#→E）。' },
  { name: 'Am',     category: 'open',  baseFret: 1, frets: [-1, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0], songs: 'Californication / 海阔天空', tip: '护住 6 弦，手指第一关节尽量垂直立起。' },
  { name: 'Dm',     category: 'open',  baseFret: 1, frets: [-1, -1, 0, 2, 3, 1], fingers: [0, 0, 0, 2, 3, 1], songs: 'Californication / 海阔天空', tip: '仅扫 4–1 弦，小调情感浓郁。' },
  { name: 'Fmaj7',  category: 'open',  baseFret: 1, frets: [-1, -1, 3, 2, 1, 0], fingers: [0, 0, 3, 2, 1, 0], songs: 'Californication', tip: '过渡到大横按 F 之前的绝佳替代与色彩和弦。' },
  { name: 'A',      category: 'open',  baseFret: 1, frets: [-1, 0, 2, 2, 2, 0], fingers: [0, 0, 1, 2, 3, 0], songs: 'Boulevard 主歌', tip: '三指紧贴 2 品后缘紧凑排列，勿碰 1 弦。' },
  { name: 'Em7',    category: 'open',  baseFret: 1, frets: [0, 2, 2, 0, 3, 3], fingers: [0, 1, 2, 0, 3, 4], songs: 'Wonderwall (Capo 2)', tip: '无名指与小指焊死 1/2 弦 3 品作为锚点！' },
  { name: 'Dsus4',  category: 'open',  baseFret: 1, frets: [-1, -1, 0, 2, 3, 3], fingers: [0, 0, 0, 1, 3, 4], songs: 'Wonderwall (Capo 2)', tip: '保留 1/2 弦 3 品锚点，食指点按 3 弦 2 品。' },
  { name: 'A7sus4', category: 'open',  baseFret: 1, frets: [-1, 0, 2, 2, 3, 3], fingers: [0, 0, 1, 2, 3, 4], songs: 'Wonderwall (Capo 2)', tip: '英伦摇滚持续延音灵魂和弦。' },
  { name: 'Cadd9',  category: 'open',  baseFret: 1, frets: [-1, 3, 2, 0, 3, 3], fingers: [0, 2, 1, 0, 3, 4], songs: 'Wonderwall (Capo 2)', tip: '与 G 仅差低音两指整体下移一根弦！' },
  { name: 'A7',     category: 'open',  baseFret: 1, frets: [-1, 0, 2, 0, 2, 0], fingers: [0, 0, 2, 0, 3, 0], songs: '12 小节布鲁斯 Jam', tip: 'I 级属七和弦，带来标志性蓝调驱动感。' },
  { name: 'D7',     category: 'open',  baseFret: 1, frets: [-1, -1, 0, 2, 1, 2], fingers: [0, 0, 0, 2, 1, 3], songs: '12 小节布鲁斯 Jam', tip: 'IV 级属七和弦，注意只扫高四根弦。' },
  { name: 'E7',     category: 'open',  baseFret: 1, frets: [0, 2, 0, 1, 0, 0], fingers: [0, 2, 0, 1, 0, 0], songs: '12 小节布鲁斯 Jam', tip: 'V 级属七收束回 A7（Turnaround）。' },

  // Barre Chords (E-shape & A-shape)
  { name: 'F',      category: 'barre', baseFret: 1, barre: { fret: 1, from: 0, to: 5 }, frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1], songs: 'Californication / 海阔天空', tip: 'E 型 1 品大横按：食指微侧 15° 贴品丝，左臂自然向后杠杆借力！' },
  { name: 'Fm',     category: 'barre', baseFret: 1, barre: { fret: 1, from: 0, to: 5 }, frets: [1, 3, 3, 1, 1, 1], fingers: [1, 3, 4, 1, 1, 1], songs: 'Smells Like Teen Spirit / Boulevard', tip: '比 F 少按中指，中指可轻叠在食指背上辅助施压。' },
  { name: 'Bb',     category: 'barre', baseFret: 1, barre: { fret: 1, from: 1, to: 5 }, frets: [-1, 1, 3, 3, 3, 1], fingers: [0, 1, 3, 3, 3, 1], songs: '海阔天空', tip: 'A 型 1 品大横按：可用无名指小横按 4-3-2 弦，允许 1 弦闷音省力 50%！' },
  { name: 'Bm',     category: 'barre', baseFret: 2, barre: { fret: 2, from: 1, to: 5 }, frets: [-1, 2, 4, 4, 3, 2], fingers: [0, 1, 3, 4, 2, 1], songs: '华语摇滚高频', tip: 'A 型 2 品小三横按：食指尖顶住 6 弦做闷音保护。' },
  { name: 'G (E型)', category: 'barre', baseFret: 3, barre: { fret: 3, from: 0, to: 5 }, frets: [3, 5, 5, 4, 3, 3], fingers: [1, 3, 4, 2, 1, 1], songs: 'CAGED / 双吉他高把位', tip: 'F 和弦整体右移 2 品即是 G，张力轻很多！' },
  { name: 'C (A型)', category: 'barre', baseFret: 3, barre: { fret: 3, from: 1, to: 5 }, frets: [-1, 3, 5, 5, 5, 3], fingers: [0, 1, 3, 3, 3, 1], songs: 'CAGED / 移调伴奏', tip: 'Bb 整体右移 2 品即是 C。' },

  // Power Chords (5 chords)
  { name: 'E5',     category: 'power', baseFret: 1, frets: [0, 2, 2, -1, -1, -1], fingers: [0, 1, 2, 0, 0, 0], songs: 'Zombie 进阶 / Boulevard', tip: '开放 6 弦根音强力和弦，配合手掌闷音 PM 极凶狠。' },
  { name: 'F5',     category: 'power', baseFret: 1, frets: [1, 3, 3, -1, -1, -1], fingers: [1, 3, 4, 0, 0, 0], songs: 'Smells Like Teen Spirit', tip: '全指板通用 6 弦强力和弦指型！' },
  { name: 'G5',     category: 'power', baseFret: 3, frets: [3, 5, 5, -1, -1, -1], fingers: [1, 3, 4, 0, 0, 0], songs: 'Seven Nation Army / Boulevard', tip: '食指轻触高音 3-1 弦做护弦消音。' },
  { name: 'Ab5',    category: 'power', baseFret: 4, frets: [4, 6, 6, -1, -1, -1], fingers: [1, 3, 4, 0, 0, 0], songs: 'Smells Like Teen Spirit', tip: '从 F5 右移 3 品，注意移动瞬间保持手型框架。' },
  { name: 'A5',     category: 'power', baseFret: 5, frets: [5, 7, 7, -1, -1, -1], fingers: [1, 3, 4, 0, 0, 0], songs: 'Seven Nation Army 蓄力段', tip: '6 弦 5 品位置，摇滚高频根音锚点。' },
  { name: 'Bb5',    category: 'power', baseFret: 1, frets: [-1, 1, 3, 3, -1, -1], fingers: [0, 1, 3, 4, 0, 0], songs: 'Smells Like Teen Spirit', tip: '5 弦根音：食指尖顶住 6 弦护弦！' },
  { name: 'B5',     category: 'power', baseFret: 2, frets: [-1, 2, 4, 4, -1, -1], fingers: [0, 1, 3, 4, 0, 0], songs: 'Seven Nation Army / Boulevard', tip: '5 弦 2 品根音强力和弦。' },
  { name: 'C5',     category: 'power', baseFret: 3, frets: [-1, 3, 5, 5, -1, -1], fingers: [0, 1, 3, 4, 0, 0], songs: 'Zombie 进阶 / Boulevard', tip: '最常用 5 弦根音强力和弦，可用双指极速版。' },
  { name: 'Db5',    category: 'power', baseFret: 4, frets: [-1, 4, 6, 6, -1, -1], fingers: [0, 1, 3, 4, 0, 0], songs: 'Smells Like Teen Spirit', tip: 'Ab5 同品格向下跳一根弦即为 Db5。' },
  { name: 'D5',     category: 'power', baseFret: 5, frets: [-1, 5, 7, 7, -1, -1], fingers: [0, 1, 3, 4, 0, 0], songs: 'Seven Nation Army / Boulevard', tip: '5 弦 5 品，与 6 弦 5 品 A5 形成垂直搭配。' }
];

export function getChordByName(name) {
  return CHORD_LIBRARY.find((c) => c.name === name) || null;
}

export function getChordFreqs(chord, capo = 0) {
  const freqs = [];
  chord.frets.forEach((f, sIdx) => {
    if (f >= 0) {
      freqs.push(midiToFreq(GUITAR_STRINGS[sIdx].midi + f + capo));
    }
  });
  return freqs;
}

export function transposeChordName(name, semitones) {
  if (!semitones) return name;
  const m = name.match(/^([A-G][#b]?)(.*)$/);
  if (!m) return name;
  const pc = nameToPc(m[1]);
  const suffix = m[2].replace(/\s*\(.*\)$/, '');
  // Handle slash bass notes like D/F#
  if (suffix.includes('/')) {
    const [qual, bass] = suffix.split('/');
    const bPc = nameToPc(bass);
    return `${notePcToName(pc + semitones)}${qual}/${notePcToName(bPc + semitones)}`;
  }
  return `${notePcToName(pc + semitones)}${suffix}`;
}

// ==========================================
// CAGED System Generator (Major Triads across 0..15)
// ==========================================

// Offset is (rootFret on anchor string -> lowest fret in shape)
const CAGED_TEMPLATES = [
  { id: 'C', label: 'C 型', anchorString: 1, baseOffset: -3, rel: [[-1, 0], [3, 1], [2, 3], [0, 5], [1, 1], [0, 3]] },
  { id: 'A', label: 'A 型', anchorString: 1, baseOffset: 0,  rel: [[-1, 0], [0, 1], [2, 5], [2, 1], [2, 3], [0, 5]] },
  { id: 'G', label: 'G 型', anchorString: 0, baseOffset: -3, rel: [[3, 1], [2, 3], [0, 5], [0, 1], [0, 3], [3, 1]] },
  { id: 'E', label: 'E 型', anchorString: 0, baseOffset: 0,  rel: [[0, 1], [2, 5], [2, 1], [1, 3], [0, 5], [0, 1]] },
  { id: 'D', label: 'D 型', anchorString: 2, baseOffset: 0,  rel: [[-1, 0], [-1, 0], [0, 1], [2, 5], [3, 1], [2, 3]] }
];

export function computeCagedShapes(rootPc, enabledShapes = ['C', 'A', 'G', 'E', 'D'], maxFret = 15) {
  const dots = [];
  CAGED_TEMPLATES.forEach((tpl) => {
    if (!enabledShapes.includes(tpl.id)) return;
    const anchorOpenPc = GUITAR_STRINGS[tpl.anchorString].midi % 12;
    let baseShift = (rootPc - anchorOpenPc + 12) % 12;
    // Try both base octave and +12 octave to cover full 0..15 neck
    for (const oct of [0, 12]) {
      const shift = baseShift + oct;
      const shapeFrets = tpl.rel.map(([rf]) => (rf < 0 ? -1 : rf + shift));
      const played = shapeFrets.filter((f) => f >= 0);
      const minF = Math.min(...played);
      const maxF = Math.max(...played);
      if (minF >= 0 && maxF <= maxFret) {
        shapeFrets.forEach((f, sIdx) => {
          if (f >= 0) {
            dots.push({
              stringIdx: sIdx,
              fret: f,
              shape: tpl.id,
              degree: String(tpl.rel[sIdx][1]), // '1', '3', '5'
              note: getFretNoteInfo(sIdx, f).name
            });
          }
        });
      }
    }
  });
  return dots;
}

// ==========================================
// Minor Pentatonic & Blues Scale Generator
// ==========================================

const MINOR_PENT_INTERVALS = [
  { semi: 0,  deg: 'R',  isRoot: true },
  { semi: 3,  deg: 'b3', isRoot: false },
  { semi: 5,  deg: '4',  isRoot: false },
  { semi: 7,  deg: '5',  isRoot: false },
  { semi: 10, deg: 'b7', isRoot: false }
];

export function computePentatonicData(rootPc, { boxMode = 'box1', showBlueNote = false, showFocusZone = false, maxFret = 15 } = {}) {
  const openE = GUITAR_STRINGS[0].midi % 12; // E=4
  // Box 1 anchor fret on 6th string
  let box1Start = (rootPc - openE + 12) % 12;
  // Relative major root is +3 semitones (e.g., Am -> C)
  const relMajorPc = (rootPc + 3) % 12;

  const activeRanges = [];
  if (boxMode === 'box1' || boxMode === 'both') {
    activeRanges.push([box1Start, box1Start + 3]);
    if (box1Start === 0) activeRanges.push([12, 15]);
  }
  if (boxMode === 'box2' || boxMode === 'both') {
    const b2Start = box1Start + 2;
    const b2End = box1Start + 5;
    if (b2End <= maxFret) {
      activeRanges.push([b2Start, b2End]);
    } else {
      activeRanges.push([Math.max(0, b2Start - 12), Math.min(maxFret, b2End - 12)]);
    }
  }

  const inActiveBox = (f) => {
    if (boxMode === 'all') return true;
    return activeRanges.some(([lo, hi]) => f >= lo && f <= hi);
  };

  const intervalMap = new Map();
  MINOR_PENT_INTERVALS.forEach((it) => intervalMap.set((rootPc + it.semi) % 12, it));
  const bluePc = (rootPc + 6) % 12;

  const notes = [];
  for (let s = 0; s < 6; s++) {
    for (let f = 0; f <= maxFret; f++) {
      const info = getFretNoteInfo(s, f);
      const isBlue = showBlueNote && info.pc === bluePc;
      const degObj = intervalMap.get(info.pc);
      if (!degObj && !isBlue) continue;

      const active = inActiveBox(f);
      // "三音造句区": 3rd & 2nd strings inside Box 1
      const inFocus = showFocusZone && (s === 3 || s === 4) && f >= box1Start && f <= box1Start + 3;

      notes.push({
        ...info,
        deg: isBlue ? 'b5' : degObj.deg,
        isRoot: !isBlue && degObj.isRoot,
        isRelMajorRoot: !isBlue && info.pc === relMajorPc,
        isBlue,
        inBox: active,
        inFocus
      });
    }
  }

  return {
    rootName: notePcToName(rootPc),
    relMajorName: notePcToName(relMajorPc),
    box1Start,
    activeRanges,
    notes
  };
}

// ==========================================
// Note Quiz Generator
// ==========================================

export function generateNoteQuizQuestion(mode = '65_natural', maxFret = 12) {
  const stringPool = mode === '65_natural' ? [0, 1] : [0, 1, 2, 3, 4, 5];
  const candidates = [];
  for (const s of stringPool) {
    for (let f = 0; f <= maxFret; f++) {
      const info = getFretNoteInfo(s, f);
      if (mode === '65_natural' && !info.isNatural) continue;
      candidates.push(info);
    }
  }
  const pick = candidates[Math.floor(Math.random() * candidates.length)];
  const answerPool = mode === '65_natural'
    ? ['E', 'F', 'G', 'A', 'B', 'C', 'D']
    : NOTE_NAMES_SHARP;

  return {
    stringIdx: pick.stringIdx,
    stringNumber: pick.stringNumber,
    fret: pick.fret,
    correctName: pick.name,
    midi: pick.midi,
    freq: pick.freq,
    options: answerPool
  };
}

// ==========================================
// Reusable SVG Generators (Chord Diagram & Full Neck)
// ==========================================

export function renderChordDiagramSvg(chord, { size = 'sm', capo = 0 } = {}) {
  const w = size === 'lg' ? 168 : 112;
  const h = size === 'lg' ? 186 : 128;
  const padX = size === 'lg' ? 26 : 18;
  const padTop = size === 'lg' ? 30 : 22;
  const padBot = size === 'lg' ? 18 : 12;
  const gridW = w - padX * 2;
  const gridH = h - padTop - padBot;
  const strGap = gridW / 5;
  const fretCount = 4;
  const fretGap = gridH / fretCount;

  const base = chord.baseFret || 1;
  const parts = [];

  // Nut or base fret label
  if (base === 1) {
    parts.push(`<rect x="${padX - 1}" y="${padTop - 4}" width="${gridW + 2}" height="5" rx="1.5" fill="#d9c6a8"/>`);
  } else {
    parts.push(`<text x="${padX - 7}" y="${padTop + fretGap * 0.62}" text-anchor="end" font-size="${size === 'lg' ? 11 : 9}" fill="#e6993e" font-weight="700">${base}</text>`);
  }

  // Fret lines
  for (let f = 0; f <= fretCount; f++) {
    const y = padTop + f * fretGap;
    parts.push(`<line x1="${padX}" y1="${y}" x2="${padX + gridW}" y2="${y}" stroke="#595e6b" stroke-width="${f === 0 ? 1.8 : 1}"/>`);
  }
  // String lines
  for (let s = 0; s < 6; s++) {
    const x = padX + s * strGap;
    const sw = 1.9 - s * 0.19;
    parts.push(`<line x1="${x}" y1="${padTop}" x2="${x}" y2="${padTop + gridH}" stroke="#9ea4b2" stroke-width="${sw.toFixed(2)}"/>`);
  }

  // Barre arc
  if (chord.barre) {
    const relF = chord.barre.fret - base + 1;
    if (relF >= 1 && relF <= fretCount) {
      const x1 = padX + chord.barre.from * strGap;
      const x2 = padX + chord.barre.to * strGap;
      const y = padTop + (relF - 0.5) * fretGap;
      parts.push(`<rect x="${x1 - 6}" y="${y - (size === 'lg' ? 8 : 6)}" width="${x2 - x1 + 12}" height="${size === 'lg' ? 16 : 12}" rx="8" fill="#e6993e" opacity="0.9"/>`);
    }
  }

  // Mute / Open / Dots
  const r = size === 'lg' ? 8.5 : 6;
  chord.frets.forEach((f, sIdx) => {
    const x = padX + sIdx * strGap;
    if (f < 0) {
      parts.push(`<text x="${x}" y="${padTop - 9}" text-anchor="middle" font-size="${size === 'lg' ? 12 : 9.5}" fill="#e05548" font-weight="700">×</text>`);
    } else if (f === 0) {
      parts.push(`<circle cx="${x}" cy="${padTop - 12}" r="${size === 'lg' ? 4.5 : 3.2}" fill="none" stroke="#2ecc71" stroke-width="1.6"/>`);
    } else {
      const relF = f - base + 1;
      if (relF >= 1 && relF <= fretCount) {
        const y = padTop + (relF - 0.5) * fretGap;
        const finger = chord.fingers?.[sIdx] || '';
        const isRoot = sIdx === 0 || (chord.frets[0] < 0 && sIdx === 1);
        parts.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${isRoot ? '#e05548' : '#e6993e'}"/>`);
        if (finger && size === 'lg') {
          parts.push(`<text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="9.5" fill="#101216" font-weight="800">${finger}</text>`);
        }
      }
    }
  });

  if (capo > 0 && size === 'lg') {
    parts.push(`<text x="${w / 2}" y="${h - 4}" text-anchor="middle" font-size="10" fill="#969aa8">相对 Capo ${capo} 品</text>`);
  }

  return `<svg class="chord-svg chord-svg-${size}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${chord.name}">${parts.join('')}</svg>`;
}

export function renderFretboardSvg({
  maxFret = 15,
  dots = [],
  highlight3to2 = false,
  capo = 0,
  quizTarget = null
} = {}) {
  const w = 1040;
  const h = 236;
  const leftPad = 62;
  const rightPad = 24;
  const topPad = 32;
  const botPad = 36;
  const boardW = w - leftPad - rightPad;
  const boardH = h - topPad - botPad;
  const strGap = boardH / 5;
  const fretW = boardW / maxFret;
  const inlayFrets = [3, 5, 7, 9, 12, 15];

  const getFretX = (f) => {
    if (f === 0) return leftPad - 20;
    return leftPad + (f - 0.5) * fretW;
  };
  // Display 1st string (high e) at TOP like guitar TAB, 6th string (low E) at BOTTOM!
  const getStringY = (stringIdx) => topPad + (5 - stringIdx) * strGap;

  const parts = [];
  parts.push(`
    <defs>
      <linearGradient id="rosewood" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#2c2019"/>
        <stop offset="50%" stop-color="#231914"/>
        <stop offset="100%" stop-color="#1a120e"/>
      </linearGradient>
    </defs>
  `);

  // Fingerboard body
  parts.push(`<rect x="${leftPad}" y="${topPad - 10}" width="${boardW}" height="${boardH + 20}" rx="4" fill="url(#rosewood)" stroke="#3e2d24" stroke-width="1"/>`);

  // Inlays
  inlayFrets.forEach((f) => {
    if (f > maxFret) return;
    const cx = leftPad + (f - 0.5) * fretW;
    if (f === 12) {
      parts.push(`<circle cx="${cx}" cy="${topPad + boardH * 0.3}" r="5.5" fill="#d9cbb8" opacity="0.32"/>`);
      parts.push(`<circle cx="${cx}" cy="${topPad + boardH * 0.7}" r="5.5" fill="#d9cbb8" opacity="0.32"/>`);
    } else {
      parts.push(`<circle cx="${cx}" cy="${topPad + boardH * 0.5}" r="5.5" fill="#d9cbb8" opacity="0.28"/>`);
    }
  });

  // Highlight 3->2 major third offset band
  if (highlight3to2) {
    const y2 = getStringY(4); // 2nd string B
    const y3 = getStringY(3); // 3rd string G
    const midY = (y2 + y3) / 2;
    parts.push(`<rect x="${leftPad}" y="${y2 - 5}" width="${boardW}" height="${y3 - y2 + 10}" fill="#e6993e" opacity="0.08"/>`);
    parts.push(`<line x1="${leftPad}" y1="${midY}" x2="${leftPad + boardW}" y2="${midY}" stroke="#e6993e" stroke-dasharray="6 5" stroke-width="1.3" opacity="0.7"/>`);
    parts.push(`<text x="${leftPad + boardW - 6}" y="${midY - 3}" text-anchor="end" font-size="10" fill="#e6993e" font-weight="600">3→2 弦大三度偏移 (+1品)</text>`);
  }

  // Nut
  parts.push(`<rect x="${leftPad - 5}" y="${topPad - 10}" width="6" height="${boardH + 20}" rx="1.5" fill="#e6d6bc"/>`);

  // Fret wires & numbers
  for (let f = 1; f <= maxFret; f++) {
    const x = leftPad + f * fretW;
    parts.push(`<line x1="${x}" y1="${topPad - 10}" x2="${x}" y2="${topPad + boardH + 10}" stroke="#7b808c" stroke-width="${f === 12 ? 2.4 : 1.5}" opacity="0.8"/>`);
    const isMarked = inlayFrets.includes(f);
    parts.push(`<text x="${leftPad + (f - 0.5) * fretW}" y="${h - 10}" text-anchor="middle" font-size="${isMarked ? 12 : 10.5}" fill="${isMarked ? '#e6993e' : '#7b808c'}" font-weight="${isMarked ? '700' : '500'}">${f}</text>`);
  }
  parts.push(`<text x="${leftPad - 20}" y="${h - 10}" text-anchor="middle" font-size="10.5" fill="#7b808c">空</text>`);

  // Capo bar
  if (capo > 0 && capo <= maxFret) {
    const cx = leftPad + (capo - 0.5) * fretW;
    parts.push(`<rect x="${cx - 7}" y="${topPad - 16}" width="14" height="${boardH + 32}" rx="6" fill="#4f9cf9" opacity="0.88" stroke="#9ac6ff" stroke-width="1"/>`);
    parts.push(`<text x="${cx}" y="${topPad - 20}" text-anchor="middle" font-size="10" fill="#9ac6ff" font-weight="700">Capo ${capo}</text>`);
  }

  // Strings (6th thickest -> 1st thinnest)
  for (let s = 0; s < 6; s++) {
    const y = getStringY(s);
    const sw = 3.2 - s * 0.42;
    const label = ['E', 'A', 'D', 'G', 'B', 'e'][s];
    parts.push(`<text x="16" y="${y + 4}" text-anchor="middle" font-size="12" fill="#b4b8c4" font-weight="700">${label}</text>`);
    parts.push(`<line x1="${leftPad}" y1="${y}" x2="${leftPad + boardW}" y2="${y}" stroke="${s < 4 ? '#c5a57e' : '#cfd5e2'}" stroke-width="${sw.toFixed(2)}" opacity="0.85"/>`);
  }

  // Interactive invisible click targets for every fret on every string
  for (let s = 0; s < 6; s++) {
    const y = getStringY(s);
    for (let f = 0; f <= maxFret; f++) {
      const cx = getFretX(f);
      const hitW = f === 0 ? 30 : fretW;
      parts.push(`<rect class="fret-hit" data-fret-string="${s}" data-fret-num="${f}" x="${cx - hitW / 2}" y="${y - strGap / 2 + 2}" width="${hitW}" height="${strGap - 4}" fill="transparent" style="cursor:pointer"/>`);
    }
  }

  // Highlighted note dots
  dots.forEach((d) => {
    const cx = getFretX(d.fret);
    const cy = getStringY(d.stringIdx);
    const fill = d.fill || '#e6993e';
    const textFill = d.textFill || '#101216';
    const opacity = d.opacity ?? 1;
    const radius = d.radius || 11.5;
    const stroke = d.stroke ? ` stroke="${d.stroke}" stroke-width="${d.strokeWidth || 2.2}"` : '';
    parts.push(`
      <g class="fret-dot" data-fret-string="${d.stringIdx}" data-fret-num="${d.fret}" opacity="${opacity}" style="cursor:pointer">
        ${d.ring ? `<circle cx="${cx}" cy="${cy}" r="${radius + 4}" fill="none" stroke="${d.ring}" stroke-width="1.8" opacity="0.85"/>` : ''}
        <circle cx="${cx}" cy="${cy}" r="${radius}" fill="${fill}"${stroke}/>
        <text x="${cx}" y="${cy + 3.8}" text-anchor="middle" font-size="${String(d.label).length > 2 ? 8.5 : 10}" font-weight="800" fill="${textFill}">${d.label}</text>
      </g>`);
  });

  // Quiz target pulse
  if (quizTarget) {
    const cx = getFretX(quizTarget.fret);
    const cy = getStringY(quizTarget.stringIdx);
    parts.push(`
      <g class="quiz-dot">
        <circle cx="${cx}" cy="${cy}" r="16" fill="none" stroke="#e05548" stroke-width="2.5" opacity="0.7"/>
        <circle cx="${cx}" cy="${cy}" r="11.5" fill="#e05548"/>
        <text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="13" font-weight="800" fill="#fff">?</text>
      </g>`);
  }

  return `<svg class="fretboard-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="吉他指板">${parts.join('')}</svg>`;
}
