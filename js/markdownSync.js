// Lossless Obsidian Markdown Parser, Surgical Updater & Renderer
// Preserves YAML frontmatter formatting, wikilinks, and original CRLF/LF line endings.

export function detectLineEnding(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

export function splitLines(text) {
  const eol = detectLineEnding(text);
  return { eol, lines: text.split(/\r?\n/) };
}

export function joinLines(lines, eol) {
  return lines.join(eol);
}

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseFrontmatter(content) {
  const { lines, eol } = splitLines(content);
  if (lines[0]?.trim() !== '---') {
    return { data: {}, startLine: -1, endLine: -1, eol, lines };
  }
  let endLine = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      endLine = i;
      break;
    }
  }
  if (endLine === -1) {
    return { data: {}, startLine: -1, endLine: -1, eol, lines };
  }

  const data = {};
  let currentKey = null;
  for (let i = 1; i < endLine; i++) {
    const raw = lines[i];
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const listMatch = raw.match(/^\s+-\s+(.*)$/);
    if (listMatch && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      let val = listMatch[1].trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      data[currentKey].push(val);
      continue;
    }
    const kvMatch = raw.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (kvMatch) {
      currentKey = kvMatch[1];
      let val = kvMatch[2].trim();
      if (val === '') {
        data[currentKey] = [];
      } else if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        data[currentKey] = val.slice(1, -1);
      } else if (/^-?\d+$/.test(val)) {
        data[currentKey] = Number(val);
      } else if (val === 'true') {
        data[currentKey] = true;
      } else if (val === 'false') {
        data[currentKey] = false;
      } else {
        data[currentKey] = val;
      }
    }
  }

  return { data, startLine: 0, endLine, eol, lines };
}

function extractDurationMinutes(text) {
  const m = text.match(/[（(]\s*(\d+)(?:\s*[–\-~至到]\s*(\d+))?\s*min\s*[）)]/i);
  if (!m) return null;
  if (m[2]) return Math.round((Number(m[1]) + Number(m[2])) / 2);
  return Number(m[1]);
}

function extractBpms(text) {
  const bpms = new Set();
  // Patterns like "52–60 BPM", "76 → 80 → 84 BPM", "60 BPM"
  const rangeRegex = /`?(\d{2,3})(?:\s*(?:[–\-→~]|to)\s*(\d{2,3}))?(?:\s*(?:[–\-→~]|to)\s*(\d{2,3}))?\s*BPM`?/gi;
  let match;
  while ((match = rangeRegex.exec(text)) !== null) {
    for (let idx = 1; idx <= 3; idx++) {
      if (match[idx]) {
        const n = Number(match[idx]);
        if (n >= 30 && n <= 240) bpms.add(n);
      }
    }
  }
  return Array.from(bpms);
}

function parseTaskLine(line, lineIndex) {
  const m = line.match(/^-\s*\[([ xX])\]\s+(.+)$/);
  if (!m) return null;
  const checked = m[1].toLowerCase() === 'x';
  const rawText = m[2].trim();
  const isStar = rawText.includes('⭐');
  const durationMin = extractDurationMinutes(rawText);
  const bpms = extractBpms(rawText);

  let label = '';
  let body = rawText;
  const boldMatch = rawText.match(/^\*\*([^*]+)\*\*(?:\s*⭐)?\s*[：:]\s*(.*)$/);
  if (boldMatch) {
    label = boldMatch[1].trim();
    body = boldMatch[2].trim();
  }

  return {
    lineIndex,
    checked,
    isStar,
    durationMin,
    bpms,
    label,
    body,
    rawText
  };
}

function parseCheckInLine(line, lineIndex) {
  const m = line.match(/^-\s*\*\*打卡记录\*\*[：:]\s*日期\s*(.*?)\s*\|\s*时长\s*(.*?)\s*min\s*\|\s*达成BPM\s*(.*?)\s*\|\s*手感与问题[：:](.*)$/);
  if (!m) return null;
  const rawDate = m[1].trim();
  const rawDuration = m[2].trim();
  const rawBpm = m[3].trim();
  const rawNotes = m[4].trim();

  const isPlaceholder = (v, pat) => !v || pat.test(v);
  const date = isPlaceholder(rawDate, /^[_-]+$/) ? '' : rawDate;
  const duration = isPlaceholder(rawDuration, /^[_-]+$/) ? '' : rawDuration;
  const bpm = isPlaceholder(rawBpm, /^[_-]+$/) ? '' : rawBpm;
  const notes = rawNotes;
  const isFilled = Boolean(date) || Boolean(duration) || Boolean(bpm) || Boolean(notes);

  return {
    lineIndex,
    rawDate,
    rawDuration,
    rawBpm,
    date,
    duration,
    bpm,
    notes,
    isFilled
  };
}

export function isDayCompleted(day) {
  if (!day) return false;
  if (day.checkIn && day.checkIn.date && /^\d{4}-\d{2}-\d{2}$/.test(day.checkIn.date)) {
    return true;
  }
  const starTasks = day.tasks.filter((t) => t.isStar);
  if (starTasks.length > 0 && starTasks.every((t) => t.checked)) {
    return true;
  }
  return false;
}

export function parseWeeklyPlan(file) {
  const { data, lines, endLine } = parseFrontmatter(file.content);
  const days = [];
  let currentDay = null;
  let inGoalCallout = false;
  const goalLines = [];
  let inReview = false;
  const reviewItems = [];
  let summaryLineIndex = -1;
  let summaryLabel = '本周一句话总结';
  let summaryText = '';

  for (let i = endLine + 1; i < lines.length; i++) {
    const line = lines[i];

    if (line.match(/^>\s*\[!info\]\s*本周阶段目标/)) {
      inGoalCallout = true;
      continue;
    }
    if (inGoalCallout) {
      if (line.startsWith('>')) {
        goalLines.push(line.replace(/^>\s?/, ''));
        continue;
      } else {
        inGoalCallout = false;
      }
    }

    if (line.match(/^##\s*(?:本周日阶段验收复盘|🏆\s*半年毕业验收总清单)/)) {
      if (currentDay) {
        days.push(currentDay);
        currentDay = null;
      }
      inReview = true;
      continue;
    }

    if (inReview) {
      const task = parseTaskLine(line, i);
      if (task) {
        reviewItems.push(task);
        continue;
      }
      const sumMatch = line.match(/^-\s*\*\*((?:本周|第\s*\d+\s*月|上半程[^*]*|半年)(?:一句话总结|终极感言[^*]*))\*\*[：:]\s*(.*)$/);
      if (sumMatch) {
        summaryLineIndex = i;
        summaryLabel = sumMatch[1].trim();
        summaryText = sumMatch[2].trim();
        continue;
      }
    }

    const dayMatch = line.match(/^###\s*Day\s*(\d+)\s*[（(]([^）)]+)[）)]\s*[—\-–]\s*(.+)$/);
    if (dayMatch) {
      if (currentDay) days.push(currentDay);
      currentDay = {
        dayNumber: Number(dayMatch[1]),
        weekday: dayMatch[2].trim(),
        title: dayMatch[3].trim(),
        headingLine: i,
        tasks: [],
        checkIn: null
      };
      inReview = false;
      continue;
    }

    if (currentDay) {
      const task = parseTaskLine(line, i);
      if (task) {
        currentDay.tasks.push(task);
        continue;
      }
      const checkIn = parseCheckInLine(line, i);
      if (checkIn) {
        currentDay.checkIn = checkIn;
        continue;
      }
      if (line.trim() === '---') {
        days.push(currentDay);
        currentDay = null;
      }
    }
  }
  if (currentDay) days.push(currentDay);

  const completedDays = days.filter(isDayCompleted).length;
  const totalTasks = days.reduce((sum, d) => sum + d.tasks.length, 0);
  const completedTasks = days.reduce((sum, d) => sum + d.tasks.filter((t) => t.checked).length, 0);
  const starTasks = days.reduce((sum, d) => sum + d.tasks.filter((t) => t.isStar).length, 0);
  const completedStarTasks = days.reduce((sum, d) => sum + d.tasks.filter((t) => t.isStar && t.checked).length, 0);

  return {
    file,
    path: file.path,
    name: file.name,
    title: data.title || file.name,
    month: Number(data.month) || 1,
    week: Number(data.week) || 1,
    phase: data.phase || '',
    status: data.status || '未开始',
    daysCompletedFrontmatter: Number(data.days_completed) || 0,
    completedDays,
    targetBpm: String(data.target_bpm || ''),
    songs: Array.isArray(data.songs) ? data.songs : [],
    goalMarkdown: goalLines.join('\n'),
    days,
    reviewItems,
    summaryLineIndex,
    summaryLabel,
    summaryText,
    stats: {
      totalTasks,
      completedTasks,
      starTasks,
      completedStarTasks
    }
  };
}

const SONG_GROOVE_MAP = {
  1: { groove: 'rock8', chords: ['Em', 'C', 'G', 'D', 'Cmaj7', 'G6', 'D/F#'] },
  2: { groove: 'garage', chords: ['E5', 'G5', 'A5', 'D5', 'C5', 'B5'] },
  3: { groove: 'rock8', chords: ['Em', 'G', 'D', 'C'] },
  4: { groove: 'grunge16', chords: ['F5', 'Bb5', 'Ab5', 'Db5'] },
  5: { groove: 'britpop', chords: ['Em7', 'G', 'Dsus4', 'A7sus4', 'Cadd9'] },
  6: { groove: 'punk', chords: ['Em', 'G', 'D', 'A', 'C5', 'G5', 'D5', 'E5'] },
  7: { groove: 'rock8', chords: ['Am', 'Fmaj7', 'C', 'G', 'Dm', 'F'] },
  8: { groove: 'rock8', chords: ['F', 'C', 'Dm', 'Am', 'Bb'] }
};

function detectCapo(keyStr = '', content = '') {
  const m = (keyStr + ' ' + content.slice(0, 600)).match(/Capo\s*(\d+)/i);
  if (m) return Number(m[1]);
  const m2 = content.slice(0, 600).match(/夹\s*(\d+)\s*品/);
  if (m2) return Number(m2[1]);
  return 0;
}

export function parseSong(file) {
  const { data, lines, endLine } = parseFrontmatter(file.content);
  const milestones = [];
  let inMilestones = false;

  for (let i = endLine + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.match(/^##\s*.*打卡清单/)) {
      inMilestones = true;
      continue;
    }
    if (inMilestones && line.startsWith('## ')) {
      inMilestones = false;
    }
    if (inMilestones) {
      const task = parseTaskLine(line, i);
      if (task) milestones.push(task);
    }
  }

  const order = Number(data.song_order) || 1;
  const preset = SONG_GROOVE_MAP[order] || { groove: 'rock8', chords: ['Em', 'C', 'G', 'D'] };

  return {
    file,
    path: file.path,
    name: file.name,
    title: data.title || file.name,
    order,
    artist: data.artist || '',
    key: data.key || '',
    bpm: Number(data.bpm) || 80,
    month: Number(data.month) || 1,
    difficulty: data.difficulty || '',
    status: data.status || '未开始',
    tags: Array.isArray(data.tags) ? data.tags : [],
    capo: detectCapo(String(data.key || ''), file.content),
    recommendedGroove: preset.groove,
    chordNames: preset.chords,
    milestones
  };
}

export function parseOverview(file) {
  if (!file) return null;
  const { data, lines, endLine } = parseFrontmatter(file.content);
  const checklist = [];
  let inChecklist = false;
  for (let i = endLine + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.match(/^##\s*二、.*起步清单/)) {
      inChecklist = true;
      continue;
    }
    if (inChecklist && line.startsWith('## ')) {
      break;
    }
    if (inChecklist) {
      const task = parseTaskLine(line, i);
      if (task) checklist.push(task);
    }
  }
  return {
    file,
    path: file.path,
    title: data.title || file.name,
    startDate: data.start_date || '2026-12-27',
    targetInstrument: data.target_instrument || '雅马哈可插电六弦木吉他（电箱琴）',
    durationWeeks: Number(data.duration_weeks) || 24,
    durationDays: Number(data.duration_days) || 168,
    checklist
  };
}

export function parseVault(files = []) {
  const byPath = new Map();
  const byName = new Map();
  const weeklyPlans = [];
  const songs = [];
  const docs = [];
  let overview = null;

  for (const file of files) {
    byPath.set(file.path, file);
    byName.set(file.name, file);
    const { data } = parseFrontmatter(file.content);
    const type = String(data.type || '');

    if (file.name === '00-总览与打卡看板' || type === 'dashboard') {
      overview = parseOverview(file);
    } else if (type === 'weekly-plan') {
      weeklyPlans.push(parseWeeklyPlan(file));
    } else if (type === 'song') {
      songs.push(parseSong(file));
    } else {
      docs.push({
        file,
        path: file.path,
        name: file.name,
        folder: file.folder,
        title: data.title || file.name,
        type: type || 'doc',
        tags: Array.isArray(data.tags) ? data.tags : []
      });
    }
  }

  weeklyPlans.sort((a, b) => a.week - b.week);
  songs.sort((a, b) => a.order - b.order);

  // Build flat 168-day lookup list
  const allDays = [];
  for (const w of weeklyPlans) {
    for (const d of w.days) {
      allDays.push({ week: w.week, month: w.month, weekTitle: w.title, day: d });
    }
  }

  return {
    files,
    byPath,
    byName,
    overview,
    weeklyPlans,
    songs,
    docs,
    allDays
  };
}

// ==========================================
// Lossless Surgical Updaters
// ==========================================

export function toggleLineCheckbox(content, lineIndex, checked) {
  const { lines, eol } = splitLines(content);
  if (lineIndex < 0 || lineIndex >= lines.length) return content;
  const mark = checked ? 'x' : ' ';
  lines[lineIndex] = lines[lineIndex].replace(/^(-\s*\[)[ xX](\])/, `$1${mark}$2`);
  return joinLines(lines, eol);
}

export function updateCheckInLine(content, lineIndex, { date, duration, bpm, notes }) {
  const { lines, eol } = splitLines(content);
  if (lineIndex < 0 || lineIndex >= lines.length) return content;
  const d = (date || '').trim() || '____-__-__';
  const dur = (String(duration ?? '')).trim() || '___';
  const b = (String(bpm ?? '')).trim() || '___';
  const n = (notes || '').trim();
  const suffix = n ? ` ${n}` : '';
  lines[lineIndex] = `- **打卡记录**：日期 ${d} | 时长 ${dur} min | 达成BPM ${b} | 手感与问题：${suffix}`;
  return joinLines(lines, eol);
}

export function updateWeeklySummaryLine(content, lineIndex, summary) {
  const { lines, eol } = splitLines(content);
  if (lineIndex < 0 || lineIndex >= lines.length) return content;
  const s = (summary || '').trim();
  const labelMatch = lines[lineIndex].match(/^(-\s*\*\*[^*]+\*\*[：:])/);
  const prefix = labelMatch ? labelMatch[1] : '- **本周一句话总结**：';
  lines[lineIndex] = s ? `${prefix}${s}` : prefix;
  return joinLines(lines, eol);
}

export function patchFrontmatterField(content, key, value) {
  const { lines, eol, endLine } = parseFrontmatter(content);
  if (endLine === -1) return content;
  const keyRegex = new RegExp(`^${key}:\\s*.*$`);
  let found = false;
  for (let i = 1; i < endLine; i++) {
    if (keyRegex.test(lines[i])) {
      lines[i] = `${key}: ${value}`;
      found = true;
      break;
    }
  }
  if (!found) {
    lines.splice(endLine, 0, `${key}: ${value}`);
  }
  return joinLines(lines, eol);
}

export function recomputeAndPatchWeeklyFrontmatter(content) {
  const parsed = parseWeeklyPlan({ path: '', name: '', folder: '', content });
  const completedDays = parsed.days.filter(isDayCompleted).length;
  const anyActivity = completedDays > 0 || parsed.days.some((d) =>
    d.tasks.some((t) => t.checked) || (d.checkIn && d.checkIn.isFilled)
  );
  const newStatus = completedDays >= 7 ? '已完成' : (anyActivity ? '进行中' : '未开始');
  let next = patchFrontmatterField(content, 'days_completed', completedDays);
  next = patchFrontmatterField(next, 'status', newStatus);
  return { content: next, daysCompleted: completedDays, status: newStatus };
}

export function computeSongAutoStatus(content) {
  const parsed = parseSong({ path: '', name: '', folder: '', content });
  if (!parsed.milestones.length) return parsed.status;
  const doneCount = parsed.milestones.filter((m) => m.checked).length;
  if (doneCount >= parsed.milestones.length) return '已完成';
  if (doneCount > 0) return '进行中';
  return '未开始';
}

// ==========================================
// Obsidian-Flavored Markdown Renderer
// ==========================================

export function formatInlineMarkdown(rawText, { clickableBpm = true } = {}) {
  let text = escapeHtml(rawText);

  // Wikilinks: [[target|label]] or [[target]] (handles escaped pipe in tables "\|")
  text = text.replace(/\[\[([^\]|]+?)(?:\\?\|([^\]]+?))?\]\]/g, (_, target, label) => {
    const cleanTarget = target.trim().replace(/\\$/, '').trim();
    const display = (label || cleanTarget).trim();
    return `<button type="button" class="wikilink" data-wikilink="${escapeHtml(cleanTarget)}">${display}</button>`;
  });

  // Inline code
  text = text.replace(/`([^`]+)`/g, (_, code) => {
    const bpmMatch = clickableBpm && code.match(/^(\d{2,3})(?:\s*[–\-→~]\s*(\d{2,3}))?\s*BPM$/i);
    if (bpmMatch) {
      const targetBpm = Number(bpmMatch[2] || bpmMatch[1]);
      return `<button type="button" class="bpm-chip" data-apply-bpm="${targetBpm}" title="点击设置节拍器为 ${targetBpm} BPM">${code}</button>`;
    }
    return `<code>${code}</code>`;
  });

  // Bold & italic
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');

  // Standalone plain BPM mentions (outside tags)
  if (clickableBpm) {
    text = text.replace(/(?<![="\d>])(\d{2,3})\s*BPM(?![^<]*<\/button>)/gi, (full, num) => {
      const n = Number(num);
      if (n < 30 || n > 240) return full;
      return `<button type="button" class="bpm-chip" data-apply-bpm="${n}" title="点击设置节拍器为 ${n} BPM">${full}</button>`;
    });
  }

  return text;
}

function renderMermaidRoadmap() {
  const stages = [
    { m: '第 1 月', w: 'W01–W04', desc: '手型 · 开放和弦 · 单音 Riff', songs: 'Zombie · Seven Nation Army' },
    { m: '第 2 月', w: 'W05–W08', desc: '强力和弦 · 手掌闷音 · 插电试音', songs: '蓝莲花' },
    { m: '第 3 月', w: 'W09–W12', desc: '大横按 E/A 型 · 16 分制音', songs: 'Smells Like Teen Spirit' },
    { m: '第 4 月', w: 'W13–W16', desc: 'CAGED 移调 · 英伦切分 · 击勾滑', songs: 'Wonderwall · Boulevard' },
    { m: '第 5 月', w: 'W17–W20', desc: '五声音阶 Box1-2 · 跨弦 Solo', songs: 'Californication · 12小节Jam' },
    { m: '第 6 月', w: 'W21–W24', desc: '扒谱应急 · 三首连演 · 试音冲刺', songs: '海阔天空 · 面试通关' }
  ];
  return `<div class="roadmap-flow">${stages.map((s) => `
    <div class="roadmap-flow-card">
      <div class="rf-head"><span class="rf-month">${s.m}</span><span class="rf-week">${s.w}</span></div>
      <div class="rf-desc">${s.desc}</div>
      <div class="rf-songs">${s.songs}</div>
    </div>`).join('')}</div>`;
}

export function renderMarkdown(content, { stripFrontmatter = true, stripTopBreadcrumb = true, clickableBpm = true } = {}) {
  let body = content || '';
  if (stripFrontmatter) {
    const fm = parseFrontmatter(body);
    if (fm.endLine !== -1) {
      body = fm.lines.slice(fm.endLine + 1).join('\n');
    }
  }

  const lines = body.split(/\r?\n/);
  const out = [];
  let i = 0;

  // Skip leading empty lines and optional Obsidian breadcrumb line
  while (i < lines.length && !lines[i].trim()) i++;
  if (stripTopBreadcrumb && i < lines.length && /^\[\[00-总览与打卡看板/.test(lines[i].trim())) {
    i++;
    while (i < lines.length && !lines[i].trim()) i++;
  }

  const calloutMeta = {
    info: { icon: 'ℹ️', cls: 'callout-info' },
    tip: { icon: '💡', cls: 'callout-tip' },
    success: { icon: '✨', cls: 'callout-success' },
    important: { icon: '🎯', cls: 'callout-important' },
    warning: { icon: '⚠️', cls: 'callout-warning' },
    example: { icon: '🎸', cls: 'callout-example' },
    note: { icon: '📝', cls: 'callout-note' },
    quote: { icon: '❝', cls: 'callout-quote' }
  };

  while (i < lines.length) {
    const line = lines[i];

    // Obsidian base embed note
    if (/^!\[\[.*摇滚吉他进度看板\.base/.test(line.trim())) {
      out.push(`<div class="md-embed-note">📊 对应 Obsidian 动态看板视图，已在本工具「半年进度看板」中实时可视化。</div>`);
      i++;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^```(\w*)/);
    if (fence) {
      const lang = fence[1].toLowerCase();
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      if (lang === 'mermaid') {
        out.push(renderMermaidRoadmap());
      } else {
        const joined = codeLines.join('\n');
        const isTab = /(?:^|\n)\s*[eBGDAE]\|[-0-9hpb/\\~xX| ]+/.test(joined);
        out.push(`<pre class="md-code ${isTab ? 'md-tab' : ''}"><code>${escapeHtml(joined)}</code></pre>`);
      }
      continue;
    }

    // Obsidian callout
    const calloutMatch = line.match(/^>\s*\[!(\w+)\]\s*(.*)$/);
    if (calloutMatch) {
      const type = calloutMatch[1].toLowerCase();
      const title = calloutMatch[2].trim();
      const meta = calloutMeta[type] || calloutMeta.info;
      const innerLines = [];
      i++;
      while (i < lines.length && lines[i].startsWith('>')) {
        innerLines.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      const innerHtml = renderMarkdown(innerLines.join('\n'), {
        stripFrontmatter: false,
        stripTopBreadcrumb: false,
        clickableBpm
      });
      out.push(`
        <div class="callout ${meta.cls}">
          ${title ? `<div class="callout-title"><span>${meta.icon}</span><span>${formatInlineMarkdown(title, { clickableBpm })}</span></div>` : ''}
          <div class="callout-body">${innerHtml}</div>
        </div>`);
      continue;
    }

    // Horizontal rule
    if (/^---+\s*$/.test(line.trim())) {
      out.push('<hr class="md-hr">');
      i++;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const lvl = hMatch[1].length;
      out.push(`<h${lvl} class="md-h${lvl}">${formatInlineMarkdown(hMatch[2].trim(), { clickableBpm })}</h${lvl}>`);
      i++;
      continue;
    }

    // Table
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|\-]+\|/.test(lines[i + 1].trim())) {
      const parseRow = (rowLine) => {
        const stripped = rowLine.trim().replace(/^\||\|$/g, '');
        // Split on unescaped pipe (ignore "\|")
        return stripped.split(/(?<!\\)\|/).map((c) => c.trim());
      };
      const headers = parseRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      out.push(`
        <div class="md-table-wrap">
          <table class="md-table">
            <thead><tr>${headers.map((h) => `<th>${formatInlineMarkdown(h, { clickableBpm })}</th>`).join('')}</tr></thead>
            <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${formatInlineMarkdown(c, { clickableBpm })}</td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>`);
      continue;
    }

    // Lists (unordered & ordered)
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const cb = lines[i].match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (cb) {
          const checked = cb[1].toLowerCase() === 'x';
          items.push(`<li class="md-check ${checked ? 'is-done' : ''}"><span class="md-check-box">${checked ? '✓' : ''}</span><span>${formatInlineMarkdown(cb[2], { clickableBpm })}</span></li>`);
        } else {
          const text = lines[i].replace(/^\s*[-*]\s+/, '');
          items.push(`<li>${formatInlineMarkdown(text, { clickableBpm })}</li>`);
        }
        i++;
      }
      out.push(`<ul class="md-ul">${items.join('')}</ul>`);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li>${formatInlineMarkdown(text, { clickableBpm })}</li>`);
        i++;
      }
      out.push(`<ol class="md-ol">${items.join('')}</ol>`);
      continue;
    }

    // Empty line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph (gather consecutive non-block lines)
    const para = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('#') &&
      !lines[i].startsWith('```') &&
      !lines[i].startsWith('>') &&
      !lines[i].trim().startsWith('|') &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^---+\s*$/.test(lines[i].trim())
    ) {
      para.push(lines[i]);
      i++;
    }
    out.push(`<p class="md-p">${para.map((p) => formatInlineMarkdown(p, { clickableBpm })).join('<br>')}</p>`);
  }

  return out.join('\n');
}
