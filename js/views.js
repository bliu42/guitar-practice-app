// All 6 Studio View Renderers:
// Today, Songs (8), Fretboard & Theory (4 tabs), Tuner, Roadmap & Progress, Library.

import {
  escapeHtml,
  formatInlineMarkdown,
  isDayCompleted,
  renderMarkdown
} from './markdownSync.js';

import {
  CHORD_LIBRARY,
  GUITAR_STRINGS,
  ROOT_LIST,
  computeCagedShapes,
  computePentatonicData,
  findOctavePositions,
  getChordByName,
  getCrossInstrumentHint,
  getFretNoteInfo,
  midiToFreq,
  notePcToName,
  renderChordDiagramSvg,
  renderFretboardSvg,
  transposeChordName
} from './musicTheory.js';

import { BACKING_TRACKS, GROOVE_PRESETS } from './audioEngine.js';

function statusBadgeHtml(status) {
  if (status === '已完成') return `<span class="badge badge-green">✅ 已完成</span>`;
  if (status === '进行中') return `<span class="badge badge-amber">🔥 进行中</span>`;
  return `<span class="badge badge-mute">⏳ 未开始</span>`;
}

function getTodayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatSec(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// ==========================================
// 1. TODAY VIEW
// ==========================================

export function renderTodayView(state) {
  const { vault, selectedWeek, selectedDayIdx, busyMode, activeTimer, accumulatedSec, currentBpm } = state;
  const weeks = vault?.weeklyPlans || [];
  if (!weeks.length) {
    return `<div class="card">未找到周计划文档，请确认 <code>摇滚吉他半年计划</code> 目录存在。</div>`;
  }

  const week = weeks.find((w) => w.week === selectedWeek) || weeks[0];
  const day = week.days[selectedDayIdx] || week.days[0];
  const tasks = busyMode ? day.tasks.filter((t) => t.isStar) : day.tasks;
  const doneCount = tasks.filter((t) => t.checked).length;
  const dayDone = isDayCompleted(day);

  const checkIn = day.checkIn || { date: '', duration: '', bpm: '', notes: '' };
  const autoDur = accumulatedSec > 0 ? Math.max(1, Math.round(accumulatedSec / 60)) : '';
  const durVal = checkIn.duration || autoDur;
  const bpmVal = checkIn.bpm || currentBpm;
  const dateVal = checkIn.date || getTodayIso();

  const weekOptions = weeks.map((w) =>
    `<option value="${w.week}" ${w.week === week.week ? 'selected' : ''}>W${String(w.week).padStart(2, '0')} · ${escapeHtml(w.title.replace(/^W\d+\s*/, ''))} (${w.completedDays}/7)</option>`
  ).join('');

  const showReviewOpen = selectedDayIdx === 6;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">Day ${String(day.dayNumber).padStart(3, '0')}（${escapeHtml(day.weekday)}）— ${escapeHtml(day.title)}</h1>
        <p class="page-subtitle">
          第 ${week.month} 月 · W${String(week.week).padStart(2, '0')} · ${escapeHtml(week.phase.replace(/^第\d+月-/, ''))}
          ${week.targetBpm ? ` · 本周目标 <button type="button" class="bpm-chip" data-apply-bpm="${parseInt(week.targetBpm, 10) || 60}">${escapeHtml(week.targetBpm)} BPM</button>` : ''}
        </p>
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        ${dayDone ? `<span class="badge badge-green">✅ 本日已打卡</span>` : `<span class="badge badge-amber">进度 ${doneCount}/${tasks.length}</span>`}
        <button type="button" class="btn-ghost btn-sm" id="btn-jump-current">跳至当前进度</button>
      </div>
    </div>

    <div class="today-toolbar">
      <div class="selector-group">
        <button type="button" class="btn-icon" id="btn-prev-day" title="上一天">←</button>
        <select id="select-week" aria-label="选择周次">${weekOptions}</select>
        <button type="button" class="btn-icon" id="btn-next-day" title="下一天">→</button>
      </div>
      <div class="mode-toggle" role="group" aria-label="练习模式">
        <button type="button" class="mode-btn ${!busyMode ? 'is-active' : ''}" data-busy-mode="0">常规模式 (45–60 min)</button>
        <button type="button" class="mode-btn ${busyMode ? 'is-active' : ''}" data-busy-mode="1">⭐ 忙日保底 (25 min)</button>
      </div>
    </div>

    <div class="day-strip">
      ${week.days.map((d, idx) => {
        const done = isDayCompleted(d);
        return `
          <button type="button" class="day-pill ${idx === selectedDayIdx ? 'is-active' : ''} ${done ? 'is-done' : ''}" data-select-day="${idx}">
            <div class="day-pill-top">
              <span>${escapeHtml(d.weekday)}</span>
              <span class="day-pill-dot"></span>
            </div>
            <div class="day-pill-num">D${String(d.dayNumber).padStart(3, '0')}</div>
          </button>`;
      }).join('')}
    </div>

    <div class="today-grid">
      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="card">
          <div class="card-title" style="justify-content:space-between;">
            <span>📋 今日练习清单 ${busyMode ? '<span class="badge badge-amber">仅核心 ⭐ 项</span>' : ''}</span>
            <span style="font-size:12px;color:var(--text-dim);font-weight:500;">勾选即时同步至 ${escapeHtml(week.name)}.md</span>
          </div>
          <div class="task-list">
            ${tasks.map((t) => {
              const isTimerHere = activeTimer && activeTimer.lineIndex === t.lineIndex && activeTimer.week === week.week;
              const targetBpm = t.bpms.length ? t.bpms[0] : null;
              return `
                <div class="task-card ${t.checked ? 'is-done' : ''} ${t.isStar ? 'is-star' : ''}">
                  <input type="checkbox" class="task-check" data-task-line="${t.lineIndex}" ${t.checked ? 'checked' : ''} aria-label="${escapeHtml(t.label || t.body)}">
                  <div>
                    <div class="task-head">
                      ${t.isStar ? '<span title="忙日核心保底项">⭐</span>' : ''}
                      ${t.label ? `<span class="task-label">${formatInlineMarkdown(t.label, { clickableBpm: false })}</span>` : ''}
                      ${t.durationMin ? `<span class="badge badge-mute">${t.durationMin} min</span>` : ''}
                    </div>
                    <div class="task-body">${formatInlineMarkdown(t.label ? t.body : t.rawText, { clickableBpm: true })}</div>
                  </div>
                  <div class="task-actions">
                    ${t.durationMin ? `
                      <button type="button" class="timer-btn ${isTimerHere && activeTimer.running ? 'is-running' : ''}"
                        data-start-timer="${t.lineIndex}"
                        data-timer-min="${t.durationMin}"
                        data-timer-label="${escapeHtml((t.label || '练习任务').slice(0, 12))}"
                        data-timer-bpm="${targetBpm || ''}">
                        ${isTimerHere ? (activeTimer.running ? `⏸ ${formatSec(activeTimer.remainingSec)}` : `▶ ${formatSec(activeTimer.remainingSec)}`) : `⏱ ${t.durationMin}m`}
                      </button>` : ''}
                    ${targetBpm ? `<button type="button" class="bpm-chip" data-apply-bpm="${targetBpm}" title="载入节拍器速度">♩ ${targetBpm}</button>` : ''}
                  </div>
                </div>`;
            }).join('')}
          </div>
        </div>

        <details class="card goal-details" ${showReviewOpen ? '' : ''}>
          <summary>🎯 本周阶段目标与周日验收标准（W${String(week.week).padStart(2, '0')}）</summary>
          <div class="markdown-body">${renderMarkdown(week.goalMarkdown || '', { stripFrontmatter: false, stripTopBreadcrumb: false })}</div>
        </details>
      </div>

      <div style="display:flex;flex-direction:column;gap:14px;">
        <div class="card">
          <div class="card-title" style="justify-content:space-between;">
            <span>✍️ 今日打卡记录</span>
            ${accumulatedSec > 0 ? `<span class="badge badge-blue">本次累计 ${Math.max(1, Math.round(accumulatedSec / 60))} min</span>` : ''}
          </div>
          <form class="checkin-form" id="checkin-form" data-line="${day.checkIn ? day.checkIn.lineIndex : -1}">
            <div class="form-row">
              <div class="field">
                <label for="ci-date">日期</label>
                <input type="date" id="ci-date" value="${escapeHtml(dateVal)}" required>
              </div>
              <div class="field">
                <label for="ci-duration">时长 (min)</label>
                <input type="number" id="ci-duration" min="1" max="600" placeholder="45" value="${escapeHtml(durVal)}">
              </div>
              <div class="field">
                <label for="ci-bpm">达成 BPM</label>
                <input type="number" id="ci-bpm" min="30" max="240" placeholder="60" value="${escapeHtml(bpmVal)}">
              </div>
            </div>
            <div class="field">
              <label for="ci-notes">手感与问题反馈</label>
              <textarea id="ci-notes" placeholder="例如：Em-C 切换更顺，左手食指贴品丝不打品，明天尝试加到 64 BPM...">${escapeHtml(checkIn.notes || '')}</textarea>
            </div>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button type="submit" class="btn-primary">保存打卡并同步至 Obsidian</button>
            </div>
          </form>
        </div>

        <details class="card goal-details" ${showReviewOpen ? 'open' : ''}>
          <summary>🏁 W${String(week.week).padStart(2, '0')} 周日阶段验收复盘（${week.reviewItems.filter((r) => r.checked).length}/${week.reviewItems.length}）</summary>
          <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
            ${week.reviewItems.map((r) => `
              <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;font-size:13px;color:var(--text-dim);">
                <input type="checkbox" class="task-check" data-task-line="${r.lineIndex}" ${r.checked ? 'checked' : ''} style="margin-top:3px;">
                <span style="${r.checked ? 'text-decoration:line-through;color:var(--text-mute);' : ''}">${formatInlineMarkdown(r.rawText, { clickableBpm: true })}</span>
              </label>`).join('')}
          </div>
          ${week.summaryLineIndex >= 0 ? `
            <form id="summary-form" data-line="${week.summaryLineIndex}" style="display:flex;flex-direction:column;gap:8px;">
              <div class="field">
                <label for="week-summary-input">${escapeHtml(week.summaryLabel || '本周一句话总结')}</label>
                <input type="text" id="week-summary-input" value="${escapeHtml(week.summaryText)}" placeholder="写下本周最大突破或下周重点...">
              </div>
              <button type="submit" class="btn-ghost btn-sm" style="align-self:flex-end;">保存周总结</button>
            </form>` : ''}
        </details>
      </div>
    </div>
  `;
}

// ==========================================
// 2. SONGS VIEW
// ==========================================

export function renderSongsView(state) {
  const { vault, selectedSongOrder } = state;
  const songs = vault?.songs || [];
  if (!selectedSongOrder) {
    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">🎵 曲目实战库（8 首渐进摇滚）</h1>
          <p class="page-subtitle">专为雅马哈电箱琴与乐队合奏面试编排 · 点击任意曲目进入练习台</p>
        </div>
      </div>
      <div class="song-grid">
        ${songs.map((s) => {
          const done = s.milestones.filter((m) => m.checked).length;
          const total = s.milestones.length || 4;
          const pct = Math.round((done / total) * 100);
          return `
            <div class="song-card" data-open-song="${s.order}">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span class="song-order">NO.${String(s.order).padStart(2, '0')} · 第 ${s.month} 月</span>
                ${statusBadgeHtml(s.status)}
              </div>
              <div>
                <div class="song-title">${escapeHtml(s.title)}</div>
                <div class="song-artist">${escapeHtml(s.artist)}</div>
              </div>
              <div class="song-meta-row">
                <span class="badge badge-mute">调性 ${escapeHtml(s.key)}</span>
                <span class="badge badge-amber">${s.bpm} BPM</span>
                ${s.capo ? `<span class="badge badge-blue">Capo ${s.capo}</span>` : ''}
                <span class="badge badge-mute">${escapeHtml(s.difficulty)}</span>
              </div>
              <div>
                <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text-mute);margin-bottom:4px;">
                  <span>通关进度</span><span>${done}/${total} (${pct}%)</span>
                </div>
                <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
              </div>
            </div>`;
        }).join('')}
      </div>
    `;
  }

  const song = songs.find((s) => s.order === selectedSongOrder) || songs[0];
  const groove = GROOVE_PRESETS.find((g) => g.id === song.recommendedGroove) || GROOVE_PRESETS[1];
  const songChords = song.chordNames.map((n) => getChordByName(n)).filter(Boolean);
  const doneCount = song.milestones.filter((m) => m.checked).length;

  const ladders = [
    { label: '慢练 60%', pct: 0.6 },
    { label: '巩固 80%', pct: 0.8 },
    { label: '原速 100%', pct: 1.0 },
    { label: '超速 105%', pct: 1.05 }
  ];

  return `
    <div style="margin-bottom:12px;">
      <button type="button" class="btn-ghost btn-sm" id="btn-back-songs">← 返回全部 8 首曲目</button>
    </div>

    <div class="card song-detail-hero">
      <div>
        <div style="display:flex;gap:8px;align-items:center;margin-bottom:6px;">
          <span class="song-order">NO.${String(song.order).padStart(2, '0')} · 第 ${song.month} 月</span>
          <span class="badge badge-mute">${escapeHtml(song.difficulty)}</span>
          ${song.capo ? `<span class="badge badge-blue">变调夹 Capo ${song.capo}</span>` : ''}
        </div>
        <h1 class="page-title">${escapeHtml(song.title)} — ${escapeHtml(song.artist)}</h1>
        <p class="page-subtitle">调性：${escapeHtml(song.key)} · 原速：<strong>${song.bpm} BPM</strong> · 推荐鼓机：<strong>${escapeHtml(groove.name)}</strong></p>
        <div class="speed-ladder">
          ${ladders.map((l) => {
            const b = Math.round(song.bpm * l.pct);
            return `<button type="button" class="btn-chip" data-song-speed="${b}" data-song-groove="${song.recommendedGroove}">${l.label} · ${b} BPM</button>`;
          }).join('')}
          <button type="button" class="btn-primary btn-sm" data-song-play="${song.bpm}" data-song-groove="${song.recommendedGroove}">▶ 跟鼓机原速合奏</button>
        </div>
      </div>
      <div style="display:flex;flex-direction:column;gap:6px;align-items:flex-end;">
        <label style="font-size:11.5px;color:var(--text-dim);" for="song-status-select">掌握状态（同步至 Obsidian）</label>
        <select id="song-status-select" data-song-path="${escapeHtml(song.path)}" class="dock-select">
          <option value="未开始" ${song.status === '未开始' ? 'selected' : ''}>⏳ 未开始</option>
          <option value="进行中" ${song.status === '进行中' ? 'selected' : ''}>🔥 进行中</option>
          <option value="已完成" ${song.status === '已完成' ? 'selected' : ''}>✅ 已完成</option>
        </select>
        <span style="font-size:12px;color:var(--text-mute);">阶段清单 ${doneCount}/${song.milestones.length}</span>
      </div>
    </div>

    ${songChords.length ? `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-title">🎸 本曲核心和弦指型（点击试听原声扫弦）</div>
        <div class="chord-strip">
          ${songChords.map((c) => `
            <button type="button" class="chord-mini-card" data-strum-chord="${escapeHtml(c.name)}" data-strum-capo="${song.capo}">
              <div class="chord-mini-name">${escapeHtml(c.name)}</div>
              ${renderChordDiagramSvg(c, { size: 'sm', capo: song.capo })}
            </button>`).join('')}
        </div>
      </div>` : ''}

    <div class="card" style="margin-bottom:16px;">
      <div class="card-title">✅ 分阶段提速打卡清单</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${song.milestones.map((m) => `
          <label style="display:flex;align-items:flex-start;gap:10px;padding:10px 12px;border-radius:9px;background:var(--bg-elev);border:1px solid var(--border);cursor:pointer;">
            <input type="checkbox" class="task-check" data-song-check-line="${m.lineIndex}" data-song-path="${escapeHtml(song.path)}" ${m.checked ? 'checked' : ''}>
            <span style="font-size:13.5px;${m.checked ? 'text-decoration:line-through;color:var(--text-mute);' : ''}">${formatInlineMarkdown(m.rawText, { clickableBpm: true })}</span>
          </label>`).join('')}
      </div>
    </div>

    <div class="card markdown-body">
      ${renderMarkdown(song.file.content, { stripFrontmatter: true, stripTopBreadcrumb: true, clickableBpm: true })}
    </div>
  `;
}

// ==========================================
// 3. FRETBOARD & THEORY VIEW
// ==========================================

export function renderFretboardView(state) {
  const fb = state.fretboard;
  let dots = [];
  let highlight3to2 = fb.highlight3to2;
  let capo = fb.tab === 'chords' ? fb.capo : 0;
  let quizTarget = null;
  let subControls = '';
  let extraPanel = '';

  if (fb.tab === 'notes') {
    if (fb.quizActive && fb.quizQuestion) {
      quizTarget = { stringIdx: fb.quizQuestion.stringIdx, fret: fb.quizQuestion.fret };
    } else if (fb.selectedNote) {
      const { base, matches } = findOctavePositions(fb.selectedNote.stringIdx, fb.selectedNote.fret, 15);
      dots.push({
        stringIdx: base.stringIdx,
        fret: base.fret,
        label: base.name,
        fill: '#e05548',
        textFill: '#fff',
        ring: '#e05548',
        radius: 12.5
      });
      matches.forEach((m) => {
        dots.push({
          stringIdx: m.stringIdx,
          fret: m.fret,
          label: m.name,
          fill: m.isDirectOctaveShape ? '#e6993e' : '#4f9cf9',
          textFill: '#101216',
          opacity: m.isDirectOctaveShape ? 1 : 0.72,
          stroke: m.isDirectOctaveShape ? '#fff' : null,
          strokeWidth: 1.5
        });
      });
    } else {
      for (let s = 0; s < 6; s++) {
        if (fb.only65 && s > 1) continue;
        for (let f = 0; f <= 15; f++) {
          const info = getFretNoteInfo(s, f);
          if (fb.onlyNatural && !info.isNatural) continue;
          const isMarked = [0, 3, 5, 7, 12].includes(f);
          dots.push({
            stringIdx: s,
            fret: f,
            label: info.name,
            fill: isMarked ? '#e6993e' : '#323846',
            textFill: isMarked ? '#101216' : '#f3f0ea',
            opacity: info.isNatural ? 0.96 : 0.72
          });
        }
      }
    }

    subControls = `
      <div class="controls-bar">
        <button type="button" class="btn-chip ${fb.only65 ? 'is-active' : ''}" id="fb-toggle-65">仅显示 6/5 弦 (M1–M2 必背)</button>
        <button type="button" class="btn-chip ${fb.onlyNatural ? 'is-active' : ''}" id="fb-toggle-nat">仅自然音</button>
        <button type="button" class="btn-chip ${fb.highlight3to2 ? 'is-active' : ''}" id="fb-toggle-32">标出 3→2 弦大三度偏移</button>
        <button type="button" class="btn-chip ${fb.quizActive ? 'is-active' : ''}" id="fb-toggle-quiz">${fb.quizActive ? '退出寻音测验' : '🎯 指板寻音测验'}</button>
        ${fb.selectedNote ? `<button type="button" class="btn-ghost btn-sm" id="fb-clear-note">清除八度高亮</button>` : ''}
      </div>`;

    if (fb.quizActive && fb.quizQuestion) {
      extraPanel = `
        <div class="card">
          <div class="quiz-panel">
            <div>
              <div style="font-weight:700;margin-bottom:4px;">请点击红色 <code>?</code> 所在的音名（第 ${fb.quizQuestion.stringNumber} 弦 ${fb.quizQuestion.fret} 品）</div>
              <div style="font-size:12px;color:var(--text-dim);">当前连对：<strong style="color:var(--green)">${fb.quizStreak}</strong> · 总正确：${fb.quizCorrect}/${fb.quizTotal}</div>
            </div>
            <select id="fb-quiz-mode" class="dock-select">
              <option value="65_natural" ${fb.quizMode === '65_natural' ? 'selected' : ''}>6/5 弦自然音 (M1–M2)</option>
              <option value="all" ${fb.quizMode === 'all' ? 'selected' : ''}>全指板 (含升降音)</option>
            </select>
            <button type="button" class="btn-ghost btn-sm" id="fb-quiz-play">🔊 听此音</button>
            <div class="quiz-options">
              ${fb.quizQuestion.options.map((opt) => {
                let cls = '';
                if (fb.quizFeedback) {
                  if (opt === fb.quizQuestion.correctName) cls = 'is-right';
                  else if (opt === fb.quizFeedback.picked && !fb.quizFeedback.ok) cls = 'is-wrong';
                }
                return `<button type="button" class="quiz-opt ${cls}" data-quiz-ans="${opt}">${opt}</button>`;
              }).join('')}
            </div>
            ${fb.quizFeedback ? `<button type="button" class="btn-primary btn-sm" id="fb-quiz-next">下一题 →</button>` : ''}
          </div>
        </div>`;
    } else {
      extraPanel = `
        <div class="card">
          <div style="font-size:13px;color:var(--text-dim);">
            💡 <strong>操作提示：</strong>点击指板任意格子即可<strong>听到真实原声拨弦音高</strong>、查看钢琴/大提琴/古筝位置迁移提示，并自动标出该音的<strong>八度指型（橙色带白边 = 直接八度指型，跨 3→2 弦自动 +3 品）</strong>。
          </div>
        </div>`;
    }
  }

  if (fb.tab === 'chords') {
    const chord = getChordByName(fb.chordName) || CHORD_LIBRARY[0];
    const cats = [
      { id: 'all', label: '全部' },
      { id: 'open', label: '开放/曲目和弦' },
      { id: 'barre', label: '大横按' },
      { id: 'power', label: '强力和弦 (5)' }
    ];
    const list = fb.chordCategory === 'all'
      ? CHORD_LIBRARY
      : CHORD_LIBRARY.filter((c) => c.category === fb.chordCategory);

    chord.frets.forEach((f, sIdx) => {
      if (f >= 0) {
        const displayFret = f + fb.capo;
        const info = getFretNoteInfo(sIdx, displayFret);
        const isRoot = sIdx === 0 || (chord.frets[0] < 0 && sIdx === 1);
        dots.push({
          stringIdx: sIdx,
          fret: displayFret,
          label: info.name,
          fill: isRoot ? '#e05548' : '#e6993e',
          textFill: isRoot ? '#fff' : '#101216',
          radius: 12
        });
      }
    });

    const realName = transposeChordName(chord.name, fb.capo);
    subControls = `
      <div class="controls-bar">
        ${cats.map((c) => `<button type="button" class="btn-chip ${fb.chordCategory === c.id ? 'is-active' : ''}" data-chord-cat="${c.id}">${c.label}</button>`).join('')}
        <div style="margin-left:auto;display:flex;align-items:center;gap:8px;font-size:12.5px;">
          <span style="color:var(--text-dim);">变调夹 Capo：</span>
          <input type="range" id="fb-capo-slider" min="0" max="7" value="${fb.capo}" style="width:100px;accent-color:var(--blue);">
          <strong style="font-family:var(--font-mono);color:var(--blue);">${fb.capo} 品</strong>
        </div>
      </div>`;

    extraPanel = `
      <div class="card chord-detail-panel">
        <div style="text-align:center;">
          ${renderChordDiagramSvg(chord, { size: 'lg', capo: fb.capo })}
        </div>
        <div>
          <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:8px;">
            <span style="font-size:24px;font-weight:800;color:var(--amber);">${escapeHtml(chord.name)}</span>
            ${fb.capo > 0 ? `<span class="badge badge-blue">Capo ${fb.capo} 实际音高：${escapeHtml(realName)}</span>` : ''}
            <button type="button" class="btn-primary btn-sm" data-strum-chord="${escapeHtml(chord.name)}" data-strum-capo="${fb.capo}">🔊 试听扫弦</button>
          </div>
          <div style="font-size:13px;color:var(--text-dim);margin-bottom:6px;"><strong>关联曲目：</strong>${escapeHtml(chord.songs)}</div>
          <div style="font-size:13px;color:var(--text-dim);"><strong>动作要点：</strong>${escapeHtml(chord.tip)}</div>
        </div>
      </div>
      <div class="card">
        <div class="chord-lib-grid">
          ${list.map((c) => `
            <button type="button" class="chord-tile ${c.name === chord.name ? 'is-active' : ''}" data-select-chord="${escapeHtml(c.name)}">
              <div class="chord-tile-name">${escapeHtml(c.name)}</div>
              ${fb.capo > 0 ? `<div class="chord-tile-real">→ ${escapeHtml(transposeChordName(c.name, fb.capo))}</div>` : ''}
            </button>`).join('')}
        </div>
      </div>`;
  }

  if (fb.tab === 'caged') {
    const cagedDots = computeCagedShapes(fb.cagedRootPc, fb.cagedShapes, 15);
    const shapeColors = { C: '#4f9cf9', A: '#2ecc71', G: '#a78bfa', E: '#e6993e', D: '#f472b6' };
    dots = cagedDots.map((d) => ({
      stringIdx: d.stringIdx,
      fret: d.fret,
      label: d.degree === '1' ? 'R' : d.degree,
      fill: d.degree === '1' ? '#e05548' : shapeColors[d.shape],
      textFill: d.degree === '1' ? '#fff' : '#101216',
      ring: d.degree === '1' ? shapeColors[d.shape] : null
    }));

    subControls = `
      <div class="controls-bar">
        <span style="font-size:12.5px;color:var(--text-dim);">根音：</span>
        <select id="fb-caged-root" class="dock-select">
          ${ROOT_LIST.map((r) => `<option value="${r.pc}" ${r.pc === fb.cagedRootPc ? 'selected' : ''}>${r.name} 大三和弦</option>`).join('')}
        </select>
        <span style="font-size:12.5px;color:var(--text-dim);margin-left:6px;">把位开关：</span>
        ${['C', 'A', 'G', 'E', 'D'].map((s) => `
          <button type="button" class="btn-chip ${fb.cagedShapes.includes(s) ? 'is-active' : ''}" data-caged-shape="${s}" style="${fb.cagedShapes.includes(s) ? `border-color:${shapeColors[s]};color:${shapeColors[s]};` : ''}">${s} 型</button>`).join('')}
      </div>`;

    extraPanel = `
      <div class="card" style="font-size:13px;color:var(--text-dim);">
        <strong>CAGED 五把位衔接秘籍：</strong>红色 <span class="badge badge-crimson">R</span> 为根音，<code>3</code> 为大三度，<code>5</code> 为纯五度。在双吉他乐队中，当队友在低把位扫开放和弦时，你可以点开 <code>E 型</code> / <code>A 型</code> / <code>D 型</code>，在高把位只弹 4–2 弦小三和弦增加层次！
      </div>`;
  }

  if (fb.tab === 'pentatonic') {
    const pent = computePentatonicData(fb.pentRootPc, {
      boxMode: fb.pentBox,
      showBlueNote: fb.pentBlue,
      showFocusZone: fb.pentFocus,
      maxFret: 15
    });

    dots = pent.notes.map((n) => {
      let fill = '#3d4557';
      let textFill = '#f3f0ea';
      let ring = null;
      if (n.isBlue) {
        fill = '#4f9cf9';
        textFill = '#101216';
      } else if (n.isRoot) {
        fill = '#e05548';
        textFill = '#fff';
      } else if (n.isRelMajorRoot && fb.pentShowRelMajor) {
        fill = '#2ecc71';
        textFill = '#101216';
      } else if (n.inBox) {
        fill = '#e6993e';
        textFill = '#101216';
      }
      if (n.inFocus) ring = '#fff';
      return {
        stringIdx: n.stringIdx,
        fret: n.fret,
        label: n.deg,
        fill,
        textFill,
        ring,
        opacity: n.inBox || n.isBlue ? 1 : 0.25
      };
    });

    subControls = `
      <div class="controls-bar">
        <select id="fb-pent-root" class="dock-select">
          ${ROOT_LIST.map((r) => `<option value="${r.pc}" ${r.pc === fb.pentRootPc ? 'selected' : ''}>${r.name}m 小调五声 (关系大调 ${notePcToName(r.pc + 3)})</option>`).join('')}
        </select>
        ${[
          { id: 'box1', label: 'Box 1' },
          { id: 'box2', label: 'Box 2' },
          { id: 'both', label: 'Box 1+2 串联' },
          { id: 'all', label: '全指板' }
        ].map((b) => `<button type="button" class="btn-chip ${fb.pentBox === b.id ? 'is-active' : ''}" data-pent-box="${b.id}">${b.label}</button>`).join('')}
        <button type="button" class="btn-chip ${fb.pentBlue ? 'is-active' : ''}" id="fb-pent-blue">蓝调音 b5</button>
        <button type="button" class="btn-chip ${fb.pentFocus ? 'is-active' : ''}" id="fb-pent-focus">三音造句区</button>
        <button type="button" class="btn-chip ${fb.pentShowRelMajor ? 'is-active' : ''}" id="fb-pent-rel">关系大调落音 (${pent.relMajorName})</button>
      </div>`;

    extraPanel = `
      <div class="card">
        <div class="card-title">Backing Track · 内置即兴伴奏循环（配合古筝留白呼吸法！）</div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;">
          <select id="fb-backing-select" class="dock-select">
            ${BACKING_TRACKS.map((t) => `<option value="${t.id}" ${t.id === state.backingTrackId ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('')}
          </select>
          <button type="button" class="btn-primary btn-sm" id="fb-backing-toggle">${state.isPlaying && state.backingTrackId !== 'none' ? '⏹ 停止伴奏' : '▶ 启动伴奏并开始 Jam'}</button>
          <span style="font-size:12.5px;color:var(--text-dim);">红色 <strong style="color:var(--crimson)">R</strong> = 小调落音 ${pent.rootName} · 绿色 = 关系大调 ${pent.relMajorName} · 蓝色 = Blue Note <code>b5</code>（滑过不停留）</span>
        </div>
      </div>`;
  }

  let inspectorHtml = `<span style="color:var(--text-mute);">点击上方指板任意品格试听单音，并查看与钢琴 / 大提琴 / 古筝的音高对应</span>`;
  if (fb.lastClicked) {
    const info = getFretNoteInfo(fb.lastClicked.stringIdx, fb.lastClicked.fret);
    const hint = getCrossInstrumentHint(info.midi);
    inspectorHtml = `
      <span class="inspector-note">${info.fullName}</span>
      <span class="badge badge-mute">第 ${info.stringNumber} 弦 ${info.fret} 品</span>
      <span class="badge badge-amber">${info.freq.toFixed(1)} Hz</span>
      <span>🎹 ${hint.pianoKey}</span>
      <span>🎻 ${hint.celloHint}</span>
      <span>🎶 ${hint.guzheng}</span>`;
  }

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">🗺️ 交互指板与摇滚乐理实验室</h1>
        <p class="page-subtitle">专为五线谱 · 钢琴 · 古筝 · 大提琴背景打造的六弦坐标映射台（点击琴弦即可发声）</p>
      </div>
    </div>

    <div class="tab-bar">
      <button type="button" class="tab-btn ${fb.tab === 'notes' ? 'is-active' : ''}" data-fb-tab="notes">指板音名 & 八度推演</button>
      <button type="button" class="tab-btn ${fb.tab === 'chords' ? 'is-active' : ''}" data-fb-tab="chords">和弦库 & 变调夹</button>
      <button type="button" class="tab-btn ${fb.tab === 'caged' ? 'is-active' : ''}" data-fb-tab="caged">CAGED 五把位</button>
      <button type="button" class="tab-btn ${fb.tab === 'pentatonic' ? 'is-active' : ''}" data-fb-tab="pentatonic">五声音阶 & 即兴工坊</button>
    </div>

    ${subControls}

    <div class="card fretboard-card">
      ${renderFretboardSvg({ maxFret: 15, dots, highlight3to2, capo, quizTarget })}
      <div class="note-inspector">${inspectorHtml}</div>
    </div>

    ${extraPanel}
  `;
}

// ==========================================
// 4. TUNER VIEW
// ==========================================

export function renderTunerView(state) {
  const { tuner } = state;
  const capo = tuner.capo || 0;
  const reading = tuner.reading;
  const cents = reading ? Math.max(-50, Math.min(50, reading.stringCents)) : 0;
  const isTuned = reading && Math.abs(reading.stringCents) <= 4;
  const angleDeg = (cents / 50) * 68; // -68deg..+68deg needle rotation

  const isInsecure = typeof window !== 'undefined' && !window.isSecureContext;
  let hintText = tuner.statusMsg || (isInsecure ? '局域网 HTTP 模式限制麦克风调音，点击右侧琴弦即可听标准音调音！' : '点击下方琴弦听标准音，或开启麦克风实时调音');
  let hintCls = '';
  if (reading) {
    if (isTuned) {
      hintText = `✅ 音准极佳！(${reading.targetStringLabel})`;
      hintCls = 'is-tuned';
    } else if (reading.stringCents > 0) {
      hintText = `偏高 +${reading.stringCents} cents · 稍微松一点琴钮`;
      hintCls = 'is-sharp';
    } else {
      hintText = `偏低 ${reading.stringCents} cents · 稍微拧紧琴钮`;
      hintCls = 'is-flat';
    }
  }

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">🎚️ 吉他实时调音器</h1>
        <p class="page-subtitle">支持麦克风高精度音高捕捉（含变调夹偏移）与 Karplus-Strong 标准原声耳听校音</p>
      </div>
      <div style="display:flex;gap:10px;align-items:center;">
        <label style="font-size:12.5px;color:var(--text-dim);">Capo 偏移：</label>
        <select id="tuner-capo-select" class="dock-select">
          ${[0, 1, 2, 3, 4, 5, 6, 7].map((c) => `<option value="${c}" ${c === capo ? 'selected' : ''}>${c === 0 ? '标准定弦 (无变调夹)' : `夹 ${c} 品`}</option>`).join('')}
        </select>
        <button type="button" class="${tuner.isRunning ? 'btn-ghost' : 'btn-primary'}" id="tuner-toggle-btn">
          ${tuner.isRunning ? '⏹ 停止监听' : '🎙️ 开启麦克风调音'}
        </button>
      </div>
    </div>

    <div class="tuner-layout">
      <div class="card tuner-gauge-card">
        <svg viewBox="0 0 320 175" width="320" height="175" aria-label="音分表盘">
          <path d="M 30 155 A 130 130 0 0 1 290 155" fill="none" stroke="#282d39" stroke-width="14" stroke-linecap="round"/>
          <path d="M 142 26 A 130 130 0 0 1 178 26" fill="none" stroke="#2ecc71" stroke-width="14" stroke-linecap="round" opacity="0.55"/>
          <line x1="160" y1="18" x2="160" y2="42" stroke="#2ecc71" stroke-width="2.5"/>
          <text x="28" y="172" font-size="11" fill="#969aa8">-50¢</text>
          <text x="152" y="14" font-size="11" fill="#2ecc71" font-weight="700">0</text>
          <text x="266" y="172" font-size="11" fill="#969aa8">+50¢</text>
          <g id="tuner-needle-group" transform="rotate(${angleDeg} 160 155)">
            <line x1="160" y1="155" x2="160" y2="38" stroke="${isTuned ? '#2ecc71' : '#e6993e'}" stroke-width="4" stroke-linecap="round"/>
            <circle cx="160" cy="155" r="9" fill="#f3f0ea"/>
          </g>
        </svg>
        <div class="tuner-note-big ${isTuned ? 'is-tuned' : ''}" id="tuner-note-big">${reading ? escapeHtml(reading.fullName) : '--'}</div>
        <div class="tuner-freq" id="tuner-freq">${reading ? `${reading.freq.toFixed(1)} Hz · 目标 ${reading.targetFreq.toFixed(1)} Hz` : '等待拨弦...'}</div>
        <div class="tuner-hint ${hintCls}" id="tuner-hint">${escapeHtml(hintText)}</div>
      </div>

      <div class="card">
        <div class="card-title">六弦标准参考音（点击拨响试听）</div>
        <div class="pegs-grid">
          ${GUITAR_STRINGS.map((s) => {
            const targetMidi = s.midi + capo;
            const targetFreq = midiToFreq(targetMidi);
            const targetName = notePcToName(targetMidi % 12) + (Math.floor(targetMidi / 12) - 1);
            const isTarget = reading && reading.targetStringIdx === s.idx;
            const pegTuned = isTarget && isTuned;
            return `
              <button type="button" class="peg-btn ${isTarget ? 'is-target' : ''} ${pegTuned ? 'is-tuned' : ''}" data-play-string="${s.idx}" data-string-midi="${targetMidi}">
                <div>
                  <div class="peg-note">${targetName}</div>
                  <div style="font-size:11.5px;color:var(--text-dim);">${s.label}</div>
                </div>
                <div class="peg-meta">
                  <div>${targetFreq.toFixed(1)} Hz</div>
                  <div style="color:var(--amber);">🔊 试听</div>
                </div>
              </button>`;
          }).join('')}
        </div>
        <div style="margin-top:14px;font-size:12.5px;color:var(--text-dim);line-height:1.6;">
          💡 <strong>雅马哈电箱琴贴士：</strong>夹上变调夹（如 <em>Wonderwall</em> Capo 2、<em>Boulevard</em> Capo 1）后，请务必在上方选择对应品格并重新校验 6 根弦，防止高张力导致音偏高。
        </div>
      </div>
    </div>
  `;
}

// ==========================================
// 5. ROADMAP & PROGRESS VIEW
// ==========================================

export function renderRoadmapView(state) {
  const { vault } = state;
  const weeks = vault?.weeklyPlans || [];
  const songs = vault?.songs || [];
  const overview = vault?.overview;

  let completedDays = 0;
  let currentStreak = 0;
  let tempStreak = 0;
  let bestBpm = 0;
  const bpmPoints = [];

  for (const w of weeks) {
    for (const d of w.days) {
      const done = isDayCompleted(d);
      if (done) {
        completedDays += 1;
        tempStreak += 1;
        if (tempStreak > currentStreak) currentStreak = tempStreak;
      } else {
        tempStreak = 0;
      }
      if (d.checkIn && d.checkIn.bpm) {
        const b = parseInt(d.checkIn.bpm, 10);
        if (!Number.isNaN(b) && b >= 30 && b <= 240) {
          if (b > bestBpm) bestBpm = b;
          bpmPoints.push({ day: d.dayNumber, bpm: b });
        }
      }
    }
  }

  const songsDone = songs.filter((s) => s.status === '已完成').length;
  const pctTotal = Math.round((completedDays / 168) * 100);

  // Build BPM SVG chart
  let chartHtml = `<div style="color:var(--text-mute);font-size:13px;padding:34px 0;text-align:center;">在「今日练习」保存打卡记录后，这里将自动绘制 BPM 进阶曲线。</div>`;
  if (bpmPoints.length > 0) {
    const cw = 480;
    const ch = 150;
    const pad = 26;
    const minB = Math.max(30, Math.min(...bpmPoints.map((p) => p.bpm)) - 10);
    const maxB = Math.min(240, Math.max(...bpmPoints.map((p) => p.bpm)) + 10);
    const span = Math.max(20, maxB - minB);
    const pts = bpmPoints.map((p, i) => {
      const x = bpmPoints.length === 1 ? cw / 2 : pad + (i / (bpmPoints.length - 1)) * (cw - pad * 2);
      const y = ch - pad - ((p.bpm - minB) / span) * (ch - pad * 2);
      return { x, y, ...p };
    });
    const pathD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    chartHtml = `
      <svg viewBox="0 0 ${cw} ${ch}" width="100%" height="150" aria-label="BPM 进度曲线">
        <line x1="${pad}" y1="${ch - pad}" x2="${cw - pad}" y2="${ch - pad}" stroke="#2f3544" stroke-width="1"/>
        <text x="4" y="${pad + 4}" font-size="10" fill="#6d7282">${maxB}</text>
        <text x="4" y="${ch - pad + 4}" font-size="10" fill="#6d7282">${minB}</text>
        ${pts.length > 1 ? `<path d="${pathD}" fill="none" stroke="#e6993e" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
        ${pts.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="4.5" fill="#2ecc71"><title>Day ${p.day}: ${p.bpm} BPM</title></circle>`).join('')}
      </svg>`;
  }

  // Group weeks by month
  const months = [1, 2, 3, 4, 5, 6].map((m) => ({
    month: m,
    weeks: weeks.filter((w) => w.month === m)
  }));

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">📊 半年 168 天进度看板</h1>
        <p class="page-subtitle">与 Obsidian <code>摇滚吉他进度看板.base</code> 实时双向同步 · 点击任意热力格直接跳转该日</p>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">已打卡天数</div>
        <div class="kpi-value">${completedDays}<span style="font-size:15px;color:var(--text-mute);">/168</span></div>
        <div class="kpi-sub">总完成率 ${pctTotal}%</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">最长连续打卡</div>
        <div class="kpi-value" style="color:var(--green);">${currentStreak}<span style="font-size:15px;color:var(--text-mute);"> 天</span></div>
        <div class="kpi-sub">忙日 ⭐ 保底不断档</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">曲目通关</div>
        <div class="kpi-value" style="color:var(--blue);">${songsDone}<span style="font-size:15px;color:var(--text-mute);">/8</span></div>
        <div class="kpi-sub">乐队面试核心曲库</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">历史最高 BPM</div>
        <div class="kpi-value">${bestBpm || '--'}</div>
        <div class="kpi-sub">来自每日打卡记录</div>
      </div>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="card-title">24 周 × 7 天练习热力图</div>
      <div class="heatmap-wrap">
        <div class="heatmap-grid">
          ${weeks.map((w) => `
            <div class="hm-col">
              <div class="hm-week-label">W${String(w.week).padStart(2, '0')}</div>
              ${w.days.map((d, idx) => {
                const done = isDayCompleted(d);
                const partial = !done && d.tasks.some((t) => t.checked);
                const cls = done ? 'lvl-2' : (partial ? 'lvl-1' : '');
                return `<button type="button" class="hm-cell ${cls}" data-jump-week="${w.week}" data-jump-day="${idx}" title="W${String(w.week).padStart(2, '0')} Day ${d.dayNumber}：${escapeHtml(d.title)}"></button>`;
              }).join('')}
            </div>`).join('')}
        </div>
      </div>
    </div>

    <div class="roadmap-two-col">
      <div class="card">
        <div class="card-title">📈 达成 BPM 进阶曲线</div>
        ${chartHtml}
      </div>
      <div class="card">
        <div class="card-title">🎸 雅马哈电箱琴起步清单</div>
        ${overview?.checklist?.length ? `
          <div style="display:flex;flex-direction:column;gap:8px;">
            ${overview.checklist.map((item) => `
              <label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;font-size:12.8px;color:var(--text-dim);">
                <input type="checkbox" class="task-check" data-overview-line="${item.lineIndex}" ${item.checked ? 'checked' : ''} style="margin-top:2px;">
                <span style="${item.checked ? 'text-decoration:line-through;color:var(--text-mute);' : ''}">${formatInlineMarkdown(item.rawText, { clickableBpm: false })}</span>
              </label>`).join('')}
          </div>` : '<div style="color:var(--text-mute);">未找到起步清单。</div>'}
      </div>
    </div>

    ${months.map((mg) => `
      <div class="month-group">
        <h3 class="month-header">第 ${mg.month} 月 ${mg.weeks[0] ? '· ' + escapeHtml(mg.weeks[0].phase.replace(/^第\d+月-/, '')) : ''}</h3>
        <div class="weeks-grid">
          ${mg.weeks.map((w) => {
            const pct = Math.round((w.completedDays / 7) * 100);
            return `
              <div class="week-card" data-jump-week="${w.week}" data-jump-day="0">
                <div class="week-card-head">
                  <span style="font-family:var(--font-mono);color:var(--amber);font-weight:700;font-size:12px;">W${String(w.week).padStart(2, '0')}</span>
                  ${statusBadgeHtml(w.status)}
                </div>
                <div class="week-card-title">${escapeHtml(w.title.replace(/^W\d+\s*/, ''))}</div>
                <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
                <div class="week-card-meta">
                  <span>已打卡 ${w.completedDays}/7 天</span>
                  <span>目标 ${escapeHtml(w.targetBpm)} BPM</span>
                </div>
              </div>`;
          }).join('')}
        </div>
      </div>`).join('')}
  `;
}

// ==========================================
// 6. KNOWLEDGE LIBRARY VIEW
// ==========================================

export function renderLibraryView(state) {
  const { vault, selectedDocPath } = state;
  const docs = vault?.docs || [];
  const overviewFile = vault?.overview?.file;

  const groups = [
    { title: '总览与曲库索引', items: [
      ...(overviewFile ? [{ path: overviewFile.path, title: '00 总览与打卡看板' }] : []),
      ...docs.filter((d) => d.folder.includes('03-曲目库')).map((d) => ({ path: d.path, title: d.title }))
    ]},
    { title: '01 基本功训练库', items: docs.filter((d) => d.folder.includes('01-基本功')).map((d) => ({ path: d.path, title: d.title })) },
    { title: '02 吉他乐理与指板', items: docs.filter((d) => d.folder.includes('02-吉他乐理')).map((d) => ({ path: d.path, title: d.title })) },
    { title: '04 乐队实战与器材指南', items: docs.filter((d) => d.folder.includes('04-乐队实战')).map((d) => ({ path: d.path, title: d.title })) }
  ].filter((g) => g.items.length > 0);

  const activePath = selectedDocPath || (groups[1]?.items[0]?.path || groups[0]?.items[0]?.path);
  const activeFile = activePath ? vault.byPath.get(activePath) : null;

  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">📚 知识库与实战指南</h1>
        <p class="page-subtitle">完整渲染工作区内全部基本功、乐理、器材与乐队面试指南 · 支持点击 BPM 速设速度</p>
      </div>
    </div>

    <div class="library-layout">
      <div class="card doc-nav">
        ${groups.map((g) => `
          <div>
            <div class="doc-group-title">${escapeHtml(g.title)}</div>
            ${g.items.map((it) => `
              <button type="button" class="doc-btn ${it.path === activePath ? 'is-active' : ''}" data-select-doc="${escapeHtml(it.path)}">${escapeHtml(it.title)}</button>`).join('')}
          </div>`).join('')}
      </div>
      <div class="card markdown-body">
        ${activeFile
          ? renderMarkdown(activeFile.content, { stripFrontmatter: true, stripTopBreadcrumb: true, clickableBpm: true })
          : `<div style="color:var(--text-mute);">请选择左侧文档阅读。</div>`}
      </div>
    </div>
  `;
}
