// Main Application Controller & Bidirectional Obsidian Vault Sync

import {
  computeSongAutoStatus,
  isDayCompleted,
  parseFrontmatter,
  parseSong,
  parseVault,
  parseWeeklyPlan,
  patchFrontmatterField,
  recomputeAndPatchWeeklyFrontmatter,
  renderMarkdown,
  toggleLineCheckbox,
  updateCheckInLine,
  updateWeeklySummaryLine
} from './markdownSync.js';

import {
  MetronomeEngine,
  playChordStrum,
  playPluck,
  unlockIosAudio
} from './audioEngine.js';

import { renderQrSvg } from './qrcode.js';

import {
  clearDirtyFlag,
  getDirtyFiles,
  getMeta,
  loadCachedFiles,
  replaceAllCachedFiles,
  saveCachedFile,
  setMeta
} from './offlineStore.js';

import {
  computeGitBlobSha,
  fetchRemoteBlob,
  forcePullAllFromGithub,
  forcePushAllToGithub,
  isGithubConfigured,
  loadGithubConfig,
  putRemoteFile,
  saveGithubConfig,
  smartBidirectionalSync,
  syncPushSingleFile,
  testGithubConnection
} from './githubSync.js';

import { TunerEngine } from './tunerEngine.js';

import {
  generateNoteQuizQuestion,
  getChordByName,
  getChordFreqs,
  getFretNoteInfo,
  midiToFreq
} from './musicTheory.js';

import {
  renderFretboardView,
  renderLibraryView,
  renderRoadmapView,
  renderSongsView,
  renderTodayView,
  renderTunerView
} from './views.js';

const metro = new MetronomeEngine();
const tuner = new TunerEngine();

const state = {
  view: 'today',
  vault: null,
  syncOk: false,
  selectedWeek: 1,
  selectedDayIdx: 0,
  busyMode: false,
  selectedSongOrder: null,
  selectedDocPath: null,
  currentBpm: 72,
  isPlaying: false,
  backingTrackId: 'none',

  // Active task timer
  activeTimer: null, // { week, lineIndex, label, remainingSec, running }
  accumulatedSec: 0,
  timerIntervalId: null,

  // Fretboard view state
  fretboard: {
    tab: 'notes',
    only65: false,
    onlyNatural: true,
    highlight3to2: true,
    selectedNote: null,
    lastClicked: null,
    quizActive: false,
    quizMode: '65_natural',
    quizQuestion: null,
    quizFeedback: null,
    quizStreak: 0,
    quizCorrect: 0,
    quizTotal: 0,
    chordCategory: 'all',
    chordName: 'Em',
    capo: 0,
    cagedRootPc: 0, // C
    cagedShapes: ['C', 'A', 'G', 'E', 'D'],
    pentRootPc: 9, // Am
    pentBox: 'box1',
    pentBlue: false,
    pentFocus: false,
    pentShowRelMajor: true
  },

  // Tuner state
  tuner: {
    capo: 0,
    isRunning: false,
    reading: null,
    statusMsg: ''
  },

  // Drawer state
  drawerTarget: null,

  // Network / iPad modal state
  networkInfo: null,
  selectedLanUrl: '',

  // Dual-mode Runtime & GitHub Cloud Sync state
  runtimeMode: 'local', // 'local' (PC server.ps1) | 'cloud' (iPad offline PWA + GitHub)
  githubConfig: loadGithubConfig(),
  baseShaMap: new Map(),
  pendingDirtyCount: 0,
  lastSyncAt: null,
  syncBusy: false,
  conflicts: []
};

const $ = (id) => document.getElementById(id);

function showToast(msg, kind = 'ok') {
  const wrap = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${kind === 'warn' ? 'is-warn' : kind === 'err' ? 'is-err' : ''}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 2400);
}

function setSyncIndicator(mode, text) {
  const dot = $('sync-dot');
  dot.className = 'sync-dot';
  if (mode === 'ok') dot.classList.add('is-ok');
  else if (mode === 'saving') dot.classList.add('is-saving');
  else if (mode === 'err') dot.classList.add('is-err');
  $('sync-text').textContent = text;
}

function updateSidebarBadges() {
  if (!state.vault) return;
  let totalDoneDays = 0;
  state.vault.weeklyPlans.forEach((w) => { totalDoneDays += w.completedDays; });
  const songsDone = state.vault.songs.filter((s) => s.status === '已完成').length;
  $('nav-days-badge').textContent = `${totalDoneDays}/168`;
  $('nav-songs-badge').textContent = `${songsDone}/8`;

  const w = state.vault.weeklyPlans.find((x) => x.week === state.selectedWeek);
  const d = w?.days[state.selectedDayIdx];
  if (w && d) {
    $('sidebar-progress-meta').textContent = `当前浏览：W${String(w.week).padStart(2, '0')} · Day ${String(d.dayNumber).padStart(3, '0')}`;
  }
}

function findFirstIncompleteDay() {
  if (!state.vault) return { week: 1, dayIdx: 0 };
  for (const w of state.vault.weeklyPlans) {
    for (let i = 0; i < w.days.length; i++) {
      if (!isDayCompleted(w.days[i])) {
        return { week: w.week, dayIdx: i };
      }
    }
  }
  const last = state.vault.weeklyPlans[state.vault.weeklyPlans.length - 1];
  return { week: last?.week || 1, dayIdx: 6 };
}

function updatePendingBadges() {
  const count = state.pendingDirtyCount || 0;
  ['gh-pending-badge', 'tb-gh-pending-badge'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.hidden = count <= 0;
    el.textContent = String(count);
  });
  const infoEl = $('gh-pending-info');
  if (infoEl) infoEl.textContent = `待上传 ${count} 篇`;
  const modeEl = $('gh-mode-badge');
  if (modeEl) {
    modeEl.textContent = state.runtimeMode === 'local' ? '电脑本地 + GitHub' : 'iPad 离线 PWA + GitHub';
  }
  const lastEl = $('gh-last-sync');
  if (lastEl) {
    lastEl.textContent = state.lastSyncAt
      ? `上次同步：${new Date(state.lastSyncAt).toLocaleString('zh-CN', { hour12: false })}`
      : '尚未云端同步';
  }
}

async function refreshDirtyCount() {
  const dirty = await getDirtyFiles();
  state.pendingDirtyCount = dirty.length;
  updatePendingBadges();
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const host = window.location.hostname;
  const canRegister = window.location.protocol === 'https:' || host === 'localhost' || host === '127.0.0.1';
  if (!canRegister) return;
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
}

function isLikelyLocalHost() {
  const host = window.location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return true;
  // Private numeric IPv4 (LAN access to PC server.ps1)
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host);
}

async function detectRuntimeMode() {
  if (!isLikelyLocalHost()) return 'cloud';
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1400);
    const res = await fetch('/api/health', { cache: 'no-store', signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data && data.ok) return 'local';
    }
  } catch {}
  return 'cloud';
}

function renderCloudOnboarding() {
  $('view-container').innerHTML = `
    <div class="card onboarding-card">
      <div style="font-size:44px;">🎸</div>
      <h2>欢迎来到排练室离线工作台</h2>
      <p>
        当前运行在 <strong>离线优先 PWA 模式</strong>（无需家里电脑开机，地下室断网也能打开练琴，且 HTTPS 下支持 iPad 麦克风实时调音）。
        <br>首次使用只需绑定你的 <strong>GitHub 私有笔记仓库</strong> 并拉取一次计划文档，之后就会永久缓存在本机！
      </p>
      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:18px;">
        <button type="button" class="btn-primary" id="btn-onboard-github">☁️ 立即绑定 GitHub 拉取笔记</button>
      </div>
      <p style="font-size:12px;color:var(--text-mute);margin-top:16px;">
        还没上传笔记？请先在电脑端双击 <code>start.bat</code>，点击左下角「☁️ 同步」→「⬆ 上传本机全部」。
      </p>
    </div>`;
  const btn = $('btn-onboard-github');
  if (btn) btn.addEventListener('click', openGithubModal);
}

function applyModeUiVisibility() {
  const isCloud = state.runtimeMode === 'cloud';
  const pcLanBtn = $('btn-ipad-connect');
  const tbLanBtn = $('tb-ipad-connect');
  if (pcLanBtn) pcLanBtn.hidden = isCloud;
  if (tbLanBtn) tbLanBtn.hidden = isCloud;
  updatePendingBadges();
}

// ==========================================
// Vault Loading & Dual-Mode Surgical Saving
// ==========================================

async function loadVault({ preservePosition = false, silent = false } = {}) {
  state.lastSyncAt = await getMeta('lastSyncAt');
  const cached = await loadCachedFiles();
  state.baseShaMap = new Map();
  for (const c of cached) {
    if (c.baseSha) state.baseShaMap.set(c.path, c.baseSha);
  }

  if (state.runtimeMode === 'local') {
    try {
      const res = await fetch('/api/vault', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok || !Array.isArray(data.files)) throw new Error(data.error || 'Vault invalid');
      state.vault = parseVault(data.files);
      state.syncOk = true;
      // Keep local SHA cache updated for PC -> GitHub smart sync
      const cachedMap = new Map(cached.map((c) => [c.path, c]));
      const merged = [];
      for (const f of data.files) {
        const prev = cachedMap.get(f.path);
        const curSha = await computeGitBlobSha(f.content);
        const isDirty = Boolean(prev?.baseSha && prev.baseSha !== curSha) || Boolean(prev?.dirty);
        merged.push({ ...f, baseSha: prev?.baseSha || null, dirty: isDirty });
      }
      await replaceAllCachedFiles(merged);
      if (!preservePosition) {
        const pos = findFirstIncompleteDay();
        state.selectedWeek = pos.week;
        state.selectedDayIdx = pos.dayIdx;
      }
      await refreshDirtyCount();
      setSyncIndicator('ok', `已连接本机 · ${data.files.length} 篇笔记实时同步`);
      updateSidebarBadges();
      render();
      if (silent) showToast('已从电脑 Obsidian 读取最新进度');
    } catch (err) {
      if (preservePosition && state.vault) {
        setSyncIndicator('err', '刷新失败（保持当前视图）');
        return;
      }
      state.syncOk = false;
      setSyncIndicator('err', '未连接本地服务（请双击 start.bat 启动）');
      $('view-container').innerHTML = `
        <div class="card" style="max-width:640px;margin:60px auto;text-align:center;">
          <h2>无法读取《摇滚吉他半年计划》笔记库</h2>
          <p style="color:var(--text-dim);">请先双击运行 <code>D:\\Notes\\guitar-practice-tool\\start.bat</code> 启动本地同步服务，或在右上角绑定 GitHub 私有仓库使用离线模式。</p>
          <p style="font-size:12px;color:var(--text-mute);">错误信息：${err.message}</p>
        </div>`;
    }
    return;
  }

  // Cloud / Offline PWA Mode: load immediately from IndexedDB
  if (cached.length > 0) {
    state.vault = parseVault(cached);
    state.syncOk = true;
    if (!preservePosition) {
      const pos = findFirstIncompleteDay();
      state.selectedWeek = pos.week;
      state.selectedDayIdx = pos.dayIdx;
    }
    await refreshDirtyCount();
    setSyncIndicator(
      navigator.onLine ? 'ok' : 'saving',
      navigator.onLine
        ? `离线缓存已就绪 · ${cached.length} 篇`
        : `离线模式 · ${cached.length} 篇本地可用`
    );
    updateSidebarBadges();
    render();
    if (silent && navigator.onLine && isGithubConfigured(state.githubConfig)) {
      await runSmartSync({ silentToast: false });
    }
  } else {
    state.vault = null;
    await refreshDirtyCount();
    setSyncIndicator('saving', '待绑定 GitHub 拉取笔记');
    renderCloudOnboarding();
  }
}

async function writeLocalVaultFileDirect(fileObj, knownSha = null) {
  if (state.runtimeMode === 'local') {
    const res = await fetch('/api/file', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: fileObj.path, content: fileObj.content })
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${res.status}`);
    }
  }
  await saveCachedFile({ ...fileObj, baseSha: knownSha, dirty: false });
  if (knownSha) state.baseShaMap.set(fileObj.path, knownSha);
}

async function flushDirtyFilesToGithub({ silent = true } = {}) {
  if (!isGithubConfigured(state.githubConfig) || !navigator.onLine) return;
  if (state.syncBusy) return;
  const dirty = await getDirtyFiles();
  if (!dirty.length) return;

  state.syncBusy = true;
  let pushed = 0;
  let conflicts = 0;
  try {
    for (const f of dirty) {
      const knownSha = state.baseShaMap.get(f.path) || f.baseSha || null;
      const res = await syncPushSingleFile(state.githubConfig, f.path, f.content, knownSha);
      if (res.ok && res.sha) {
        state.baseShaMap.set(f.path, res.sha);
        await clearDirtyFlag(f.path, res.sha);
        pushed++;
      } else if (res.conflict) {
        conflicts++;
      }
    }
    if (pushed > 0) {
      state.lastSyncAt = new Date().toISOString();
      await setMeta('lastSyncAt', state.lastSyncAt);
      if (!silent) showToast(`☁️ 已自动上传 ${pushed} 篇离线打卡至 GitHub`);
    }
    if (conflicts > 0) {
      showToast(`⚠️ 有 ${conflicts} 篇笔记存在版本冲突，请点「☁️ 同步」处理`, 'warn');
    }
  } catch (err) {
    if (!silent) showToast(`云端上传暂缓：${err.message}`, 'warn');
  } finally {
    state.syncBusy = false;
    await refreshDirtyCount();
  }
}

async function saveVaultFile(path, newContent, label = '已同步') {
  const file = state.vault?.byPath.get(path);
  if (!file) return false;
  file.content = newContent;
  file.mtime = new Date().toISOString();
  state.vault = parseVault(state.vault.files);
  updateSidebarBadges();

  const knownSha = state.baseShaMap.get(path) || null;
  const markDirty = isGithubConfigured(state.githubConfig) || state.runtimeMode === 'cloud';

  if (state.runtimeMode === 'local') {
    setSyncIndicator('saving', '正在写回 Obsidian 笔记...');
    try {
      const res = await fetch('/api/file', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, content: newContent })
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `HTTP ${res.status}`);
      }
      const payload = await res.json();
      file.mtime = payload.mtime;
      await saveCachedFile({ ...file, baseSha: knownSha, dirty: markDirty });
      await refreshDirtyCount();
      setSyncIndicator('ok', `已同步 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`);
      showToast(label);
      return true;
    } catch (err) {
      setSyncIndicator('err', `同步失败：${err.message}`);
      showToast(`写回失败：${err.message}`, 'err');
      return false;
    }
  }

  // Cloud / Offline PWA Mode: save locally FIRST (instant & 100% offline-safe)
  await saveCachedFile({ ...file, baseSha: knownSha, dirty: true });
  await refreshDirtyCount();

  if (navigator.onLine && isGithubConfigured(state.githubConfig)) {
    setSyncIndicator('saving', '正在同步至 GitHub...');
    try {
      const res = await syncPushSingleFile(state.githubConfig, path, newContent, knownSha);
      if (res.ok && res.sha) {
        state.baseShaMap.set(path, res.sha);
        await clearDirtyFlag(path, res.sha);
        state.lastSyncAt = new Date().toISOString();
        await setMeta('lastSyncAt', state.lastSyncAt);
        await refreshDirtyCount();
        setSyncIndicator('ok', `已云端同步 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`);
        showToast(`${label}（已备份至 GitHub）`);
        return true;
      }
      if (res.conflict) {
        setSyncIndicator('saving', '检测到云端冲突，请点「☁️ 同步」处理');
        showToast('云端存在新版本，已暂存本机，请点「☁️ 同步」处理冲突', 'warn');
        return true;
      }
    } catch {}
  }

  setSyncIndicator('saving', `已离线保存 · 待上传 ${state.pendingDirtyCount} 篇`);
  showToast('已离线保存，联网后可自动同步至 GitHub', 'warn');
  return true;
}

async function fetchNetworkInfo() {
  try {
    const res = await fetch('/api/network', { cache: 'no-store' });
    if (!res.ok) return null;
    const info = await res.json();
    if (info && info.ok) {
      state.networkInfo = info;
      if (!state.selectedLanUrl) {
        state.selectedLanUrl = info.lan?.[0]?.url || info.localUrl || window.location.origin + '/';
      }
      return info;
    }
  } catch {}
  return null;
}

function renderIpadModalContent() {
  const qrBox = $('ipad-qr-box');
  const urlText = $('ipad-url-text');
  const selectWrap = $('ipad-nic-select-wrap');
  const nicSelect = $('ipad-nic-select');
  if (!qrBox || !urlText) return;

  const info = state.networkInfo;
  const lanList = info?.lan || [];
  const activeUrl = state.selectedLanUrl || lanList[0]?.url || info?.localUrl || (window.location.origin + '/');
  state.selectedLanUrl = activeUrl;

  if (lanList.length > 1) {
    selectWrap.hidden = false;
    nicSelect.innerHTML = lanList.map((e) =>
      `<option value="${e.url}" ${e.url === activeUrl ? 'selected' : ''}>${e.name} · ${e.ip}</option>`
    ).join('');
  } else {
    selectWrap.hidden = true;
  }

  urlText.textContent = activeUrl;
  try {
    qrBox.innerHTML = renderQrSvg(activeUrl, { size: 188, fg: '#101216', bg: '#ffffff' });
  } catch (err) {
    qrBox.textContent = '地址过长，请直接复制右侧链接';
  }
}

async function openIpadModal() {
  $('ipad-modal-backdrop').hidden = false;
  $('ipad-modal').hidden = false;
  await fetchNetworkInfo();
  renderIpadModalContent();
}

function closeIpadModal() {
  $('ipad-modal-backdrop').hidden = true;
  $('ipad-modal').hidden = true;
}

// ==========================================
// GitHub Cloud Sync Modal & Handlers
// ==========================================

function setGhProgress(msg) {
  const el = $('gh-progress-msg');
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
  } else {
    el.hidden = false;
    el.textContent = msg;
  }
}

function readGhFormConfig() {
  return saveGithubConfig({
    owner: $('gh-owner').value,
    repo: $('gh-repo').value,
    branch: $('gh-branch').value || 'main',
    token: $('gh-token').value
  });
}

function renderConflicts() {
  const box = $('gh-conflict-box');
  const list = $('gh-conflict-list');
  if (!box || !list) return;
  if (!state.conflicts.length) {
    box.hidden = true;
    list.innerHTML = '';
    return;
  }
  box.hidden = false;
  list.innerHTML = state.conflicts.map((c, idx) => `
    <div class="gh-conflict-row">
      <span style="word-break:break-all;">${c.path}</span>
      <div style="display:flex;gap:6px;">
        <button type="button" class="btn-ghost btn-sm" data-resolve-conflict="${idx}" data-keep="local">保留本机</button>
        <button type="button" class="btn-primary btn-sm" data-resolve-conflict="${idx}" data-keep="remote">采用云端</button>
      </div>
    </div>`).join('');
}

function openGithubModal() {
  const cfg = state.githubConfig;
  $('gh-owner').value = cfg.owner || '';
  $('gh-repo').value = cfg.repo || 'guitar-plan-notes';
  $('gh-branch').value = cfg.branch || 'main';
  $('gh-token').value = cfg.token || '';
  updatePendingBadges();
  renderConflicts();
  $('github-modal-backdrop').hidden = false;
  $('github-modal').hidden = false;
}

function closeGithubModal() {
  $('github-modal-backdrop').hidden = true;
  $('github-modal').hidden = true;
}

async function runSmartSync({ silentToast = false } = {}) {
  if (state.syncBusy) return;
  const cfg = readGhFormConfig();
  state.githubConfig = cfg;
  if (!isGithubConfigured(cfg)) {
    setGhProgress('请先填写 GitHub 用户名、私有仓库名和 Token。');
    openGithubModal();
    return;
  }
  state.syncBusy = true;
  state.conflicts = [];
  renderConflicts();
  try {
    const localFiles = state.vault ? state.vault.files : [];
    const res = await smartBidirectionalSync(cfg, {
      localFiles,
      baseShaMap: state.baseShaMap,
      writeLocalFile: async (fObj, sha) => {
        await writeLocalVaultFileDirect(fObj, sha);
      },
      onProgress: setGhProgress
    });
    state.baseShaMap = res.updatedBaseShas;
    for (const [p, sha] of res.updatedBaseShas.entries()) {
      await clearDirtyFlag(p, sha);
    }
    state.conflicts = res.conflicts;
    renderConflicts();
    state.lastSyncAt = new Date().toISOString();
    await setMeta('lastSyncAt', state.lastSyncAt);
    await loadVault({ preservePosition: Boolean(state.vault), silent: false });
    const summary = `同步完成：上传 ${res.pushed} · 拉取 ${res.pulled} · 无变化 ${res.skipped}${res.conflicts.length ? ` · 冲突 ${res.conflicts.length}` : ''}`;
    setGhProgress(summary);
    if (!silentToast) showToast(summary, res.conflicts.length ? 'warn' : 'ok');
  } catch (err) {
    setGhProgress(`同步失败：${err.message}`);
    showToast(`同步失败：${err.message}`, 'err');
  } finally {
    state.syncBusy = false;
    await refreshDirtyCount();
  }
}

async function runForcePull() {
  if (state.syncBusy) return;
  const cfg = readGhFormConfig();
  state.githubConfig = cfg;
  if (!isGithubConfigured(cfg)) {
    setGhProgress('请先填写完整的 GitHub 配置与 Token。');
    return;
  }
  state.syncBusy = true;
  state.conflicts = [];
  renderConflicts();
  try {
    const res = await forcePullAllFromGithub(cfg, async (fObj, sha) => {
      await writeLocalVaultFileDirect(fObj, sha);
    }, setGhProgress);
    state.baseShaMap = res.updatedBaseShas;
    state.lastSyncAt = new Date().toISOString();
    await setMeta('lastSyncAt', state.lastSyncAt);
    await loadVault({ preservePosition: Boolean(state.vault), silent: false });
    const msg = `✅ 已从 GitHub 拉取全部 ${res.pulled} 篇笔记到本机离线缓存！`;
    setGhProgress(msg);
    showToast(msg);
  } catch (err) {
    setGhProgress(`拉取失败：${err.message}`);
    showToast(`拉取失败：${err.message}`, 'err');
  } finally {
    state.syncBusy = false;
    await refreshDirtyCount();
  }
}

async function runForcePush() {
  if (state.syncBusy) return;
  const cfg = readGhFormConfig();
  state.githubConfig = cfg;
  if (!isGithubConfigured(cfg)) {
    setGhProgress('请先填写完整的 GitHub 配置与 Token。');
    return;
  }
  if (!state.vault || !state.vault.files.length) {
    setGhProgress('当前本机没有可上传的笔记。');
    return;
  }
  state.syncBusy = true;
  state.conflicts = [];
  renderConflicts();
  try {
    const res = await forcePushAllToGithub(cfg, state.vault.files, setGhProgress);
    state.baseShaMap = res.updatedBaseShas;
    for (const [p, sha] of res.updatedBaseShas.entries()) {
      await clearDirtyFlag(p, sha);
    }
    state.lastSyncAt = new Date().toISOString();
    await setMeta('lastSyncAt', state.lastSyncAt);
    const msg = `✅ 上传完成：写入 ${res.pushed} 篇 · 已一致 ${res.skipped} 篇`;
    setGhProgress(msg);
    showToast(msg);
  } catch (err) {
    setGhProgress(`上传失败：${err.message}`);
    showToast(`上传失败：${err.message}`, 'err');
  } finally {
    state.syncBusy = false;
    await refreshDirtyCount();
  }
}

// ==========================================
// Audio Dock & Task Timer Controls
// ==========================================

function applyBpm(bpm, autoStart = false) {
  const next = metro.setBpm(bpm);
  state.currentBpm = next;
  $('dock-bpm-val').textContent = String(next);
  $('dock-bpm-slider').value = String(next);
  if (autoStart && !metro.isPlaying) {
    metro.start();
    syncPlayButtonUi(true);
  }
}

function syncPlayButtonUi(playing) {
  state.isPlaying = playing;
  const btn = $('dock-play-btn');
  btn.classList.toggle('is-playing', playing);
  $('dock-play-icon').textContent = playing ? '⏹' : '▶';
  if (!playing) {
    document.querySelectorAll('.beat-led').forEach((l) => l.classList.remove('is-lit'));
    $('dock-chord-badge').hidden = true;
  }
}

function formatTimerClock(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function updateDockTimerPill() {
  const pill = $('dock-timer-pill');
  if (!state.activeTimer) {
    pill.hidden = true;
    return;
  }
  pill.hidden = false;
  $('dock-timer-label').textContent = state.activeTimer.label;
  $('dock-timer-time').textContent = formatTimerClock(state.activeTimer.remainingSec);
  $('dock-timer-toggle').textContent = state.activeTimer.running ? '⏸' : '▶';
}

function toggleTaskTimer(lineIndex, durationMin, label, bpm) {
  const week = state.selectedWeek;
  if (state.activeTimer && state.activeTimer.lineIndex === lineIndex && state.activeTimer.week === week) {
    state.activeTimer.running = !state.activeTimer.running;
  } else {
    state.activeTimer = {
      week,
      lineIndex,
      label: label || '练习',
      remainingSec: Math.max(60, durationMin * 60),
      running: true
    };
    if (bpm) applyBpm(bpm, false);
  }
  if (!state.timerIntervalId) {
    state.timerIntervalId = setInterval(() => {
      if (!state.activeTimer || !state.activeTimer.running) return;
      state.accumulatedSec += 1;
      state.activeTimer.remainingSec = Math.max(0, state.activeTimer.remainingSec - 1);
      updateDockTimerPill();
      // Update inline timer button without destroying form focus
      const btn = document.querySelector(`[data-start-timer="${state.activeTimer.lineIndex}"]`);
      if (btn) btn.textContent = `⏸ ${formatTimerClock(state.activeTimer.remainingSec)}`;
      if (state.activeTimer.remainingSec === 0) {
        state.activeTimer.running = false;
        showToast(`⏱「${state.activeTimer.label}」计时完成！`, 'warn');
        playPluck(midiToFreq(64), 1.4, 0.3);
        updateDockTimerPill();
        render();
      }
    }, 1000);
  }
  updateDockTimerPill();
  render();
}

// ==========================================
// Reference Drawer (for [[Wikilinks]])
// ==========================================

function openDrawerForLink(targetName) {
  if (!state.vault) return;
  const clean = targetName.split('#')[0].trim();
  const file = state.vault.byName.get(clean)
    || state.vault.files.find((f) => f.name.includes(clean) || f.path.includes(clean));

  if (!file) {
    showToast(`未找到链接文档：${clean}`, 'warn');
    return;
  }

  state.drawerTarget = file;
  const { data } = parseFrontmatter(file.content);
  const typeLabels = { song: '曲目谱例', 'weekly-plan': '周计划', technique: '基本功库', theory: '乐理与指板', guide: '实战指南', dashboard: '总览看板' };
  $('drawer-tag').textContent = typeLabels[data.type] || '参考笔记';
  $('drawer-title').textContent = data.title || file.name;
  $('drawer-body').innerHTML = renderMarkdown(file.content, { stripFrontmatter: true, stripTopBreadcrumb: true, clickableBpm: true });

  const openFullBtn = $('drawer-open-full');
  openFullBtn.hidden = false;
  $('drawer-backdrop').hidden = false;
  $('note-drawer').classList.add('is-open');
  $('note-drawer').setAttribute('aria-hidden', 'false');
}

function closeDrawer() {
  $('note-drawer').classList.remove('is-open');
  $('note-drawer').setAttribute('aria-hidden', 'true');
  $('drawer-backdrop').hidden = true;
}

// ==========================================
// Main Render
// ==========================================

function switchView(viewName) {
  if (state.view === 'tuner' && viewName !== 'tuner' && tuner.isRunning) {
    tuner.stop();
    state.tuner.isRunning = false;
    state.tuner.reading = null;
  }
  state.view = viewName;
  document.querySelectorAll('#main-nav .nav-item, #tablet-nav .tb-nav-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === viewName);
  });
  render();
  document.querySelector('.main-area').scrollTop = 0;
}

function render() {
  if (!state.vault) return;
  const container = $('view-container');
  switch (state.view) {
    case 'today':     container.innerHTML = renderTodayView(state); break;
    case 'songs':     container.innerHTML = renderSongsView(state); break;
    case 'fretboard': container.innerHTML = renderFretboardView(state); break;
    case 'tuner':     container.innerHTML = renderTunerView(state); break;
    case 'roadmap':   container.innerHTML = renderRoadmapView(state); break;
    case 'library':   container.innerHTML = renderLibraryView(state); break;
    default:          container.innerHTML = renderTodayView(state);
  }
  updateSidebarBadges();
}

// ==========================================
// Event Delegation (View Container + Drawer + Global)
// ==========================================

function bindEvents() {
  // Sidebar & Tablet top bar navigation
  $('main-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (!btn) return;
    if (btn.dataset.view === 'songs') state.selectedSongOrder = null;
    switchView(btn.dataset.view);
  });
  $('tablet-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('.tb-nav-btn');
    if (!btn) return;
    if (btn.dataset.view === 'songs') state.selectedSongOrder = null;
    switchView(btn.dataset.view);
  });

  // iPad / LAN modal & manual refresh buttons
  $('btn-ipad-connect').addEventListener('click', openIpadModal);
  $('tb-ipad-connect').addEventListener('click', openIpadModal);
  $('ipad-modal-close').addEventListener('click', closeIpadModal);
  $('ipad-modal-backdrop').addEventListener('click', closeIpadModal);
  $('ipad-nic-select').addEventListener('change', (e) => {
    state.selectedLanUrl = e.target.value;
    renderIpadModalContent();
  });
  $('ipad-copy-url').addEventListener('click', async () => {
    const url = state.selectedLanUrl || $('ipad-url-text').textContent;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      showToast('已复制局域网访问链接');
    } catch {
      const tmp = document.createElement('input');
      tmp.value = url;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
      showToast('已复制局域网访问链接');
    }
  });
  $('btn-sync-refresh').addEventListener('click', () => loadVault({ preservePosition: true, silent: true }));
  $('tb-sync-refresh').addEventListener('click', () => loadVault({ preservePosition: true, silent: true }));

  // GitHub Cloud Sync modal bindings
  $('btn-github-sync').addEventListener('click', openGithubModal);
  $('tb-github-sync').addEventListener('click', openGithubModal);
  $('github-modal-close').addEventListener('click', closeGithubModal);
  $('github-modal-backdrop').addEventListener('click', closeGithubModal);
  $('gh-toggle-token').addEventListener('click', () => {
    const inp = $('gh-token');
    const isPw = inp.type === 'password';
    inp.type = isPw ? 'text' : 'password';
    $('gh-toggle-token').textContent = isPw ? '隐' : '显';
  });
  $('gh-save-test').addEventListener('click', async () => {
    const cfg = readGhFormConfig();
    state.githubConfig = cfg;
    setGhProgress('正在测试 GitHub 连接...');
    const res = await testGithubConnection(cfg);
    if (res.ok) {
      const vis = res.private ? '私有仓库' : '公开仓库';
      setGhProgress(`✅ 连接成功：${res.fullName}（${vis}，默认分支 ${res.defaultBranch}）`);
      showToast('GitHub 连接成功！');
    } else {
      setGhProgress(`❌ ${res.error}`);
      showToast(res.error, 'err');
    }
  });
  $('gh-smart-sync').addEventListener('click', () => runSmartSync({ silentToast: false }));
  $('gh-force-pull').addEventListener('click', runForcePull);
  $('gh-force-push').addEventListener('click', runForcePush);

  $('gh-conflict-list').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-resolve-conflict]');
    if (!btn) return;
    const idx = Number(btn.dataset.resolveConflict);
    const keep = btn.dataset.keep;
    const c = state.conflicts[idx];
    if (!c) return;
    const cfg = state.githubConfig;
    try {
      if (keep === 'local') {
        const res = await putRemoteFile(cfg, c.path, c.localContent, c.remoteSha, `resolve(local): ${c.path}`);
        if (res.ok && res.sha) {
          state.baseShaMap.set(c.path, res.sha);
          await clearDirtyFlag(c.path, res.sha);
        }
      } else if (c.remoteSha) {
        const content = await fetchRemoteBlob(cfg, c.remoteSha);
        const name = c.path.split('/').pop().replace(/\.md$/i, '');
        const slash = c.path.lastIndexOf('/');
        const folder = slash >= 0 ? c.path.slice(0, slash) : '';
        await writeLocalVaultFileDirect({ path: c.path, name, folder, content, mtime: new Date().toISOString() }, c.remoteSha);
      }
      state.conflicts.splice(idx, 1);
      renderConflicts();
      await loadVault({ preservePosition: true, silent: false });
      showToast(`已解决冲突：${c.path}`);
    } catch (err) {
      showToast(`处理冲突失败：${err.message}`, 'err');
    }
  });

  // Auto-sync queued offline changes when network returns
  window.addEventListener('online', () => {
    if (state.runtimeMode === 'cloud' && isGithubConfigured(state.githubConfig)) {
      flushDirtyFilesToGithub({ silent: false });
    }
  });

  // Auto-unlock iOS Safari Web Audio on first user touch/click
  const handleFirstGesture = () => {
    unlockIosAudio();
  };
  document.addEventListener('touchstart', handleFirstGesture, { passive: true, once: true });
  document.addEventListener('pointerdown', handleFirstGesture, { passive: true, once: true });

  // Refresh latest vault state when returning to tab (e.g. switching between PC & iPad)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || !state.vault) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    loadVault({ preservePosition: true, silent: false });
  });

  // Drawer controls
  $('drawer-close').addEventListener('click', closeDrawer);
  $('drawer-backdrop').addEventListener('click', closeDrawer);
  $('drawer-open-full').addEventListener('click', () => {
    if (!state.drawerTarget) return;
    const f = state.drawerTarget;
    const { data } = parseFrontmatter(f.content);
    closeDrawer();
    if (data.type === 'song') {
      state.selectedSongOrder = Number(data.song_order) || 1;
      switchView('songs');
    } else if (data.type === 'weekly-plan') {
      state.selectedWeek = Number(data.week) || 1;
      state.selectedDayIdx = 0;
      switchView('today');
    } else {
      state.selectedDocPath = f.path;
      switchView('library');
    }
  });

  // Audio Dock wiring
  $('dock-play-btn').addEventListener('click', () => {
    const playing = metro.toggle();
    syncPlayButtonUi(playing);
  });
  $('dock-bpm-slider').addEventListener('input', (e) => {
    applyBpm(e.target.value, false);
  });
  $('dock-bpm-m4').addEventListener('click', () => applyBpm(metro.bpm - 4));
  $('dock-bpm-p4').addEventListener('click', () => applyBpm(metro.bpm + 4));
  $('dock-bpm-p6').addEventListener('click', () => applyBpm(metro.bpm + 6));
  $('dock-tap-btn').addEventListener('click', () => {
    const b = metro.tapTempo();
    $('dock-bpm-val').textContent = String(b);
    $('dock-bpm-slider').value = String(b);
    state.currentBpm = b;
  });
  $('dock-groove-select').addEventListener('change', (e) => {
    metro.setGroove(e.target.value);
  });
  $('dock-sub-select').addEventListener('change', (e) => {
    metro.setSubdivision(e.target.value);
  });
  $('dock-trainer-btn').addEventListener('click', () => {
    $('trainer-popover').hidden = !$('trainer-popover').hidden;
  });
  $('tp-enabled').addEventListener('change', (e) => {
    metro.trainerEnabled = e.target.checked;
    $('dock-trainer-btn').classList.toggle('is-active', e.target.checked);
    showToast(e.target.checked ? `已启用每 ${metro.trainerEveryBars} 小节 +${metro.trainerStep} BPM 自动升速` : '已关闭梯度提速器');
  });
  $('tp-step').addEventListener('change', (e) => { metro.trainerStep = Math.max(1, Number(e.target.value) || 4); });
  $('tp-bars').addEventListener('change', (e) => { metro.trainerEveryBars = Math.max(1, Number(e.target.value) || 4); });
  $('tp-max').addEventListener('change', (e) => { metro.trainerMaxBpm = Math.max(40, Math.min(240, Number(e.target.value) || 124)); });
  $('dock-timer-toggle').addEventListener('click', () => {
    if (!state.activeTimer) return;
    state.activeTimer.running = !state.activeTimer.running;
    updateDockTimerPill();
    if (state.view === 'today') render();
  });

  // Metronome callbacks
  metro.onBpmChange = (b) => {
    state.currentBpm = b;
    $('dock-bpm-val').textContent = String(b);
    $('dock-bpm-slider').value = String(b);
  };
  metro.onStep = ({ beat, sub, bar, fourBarMark }) => {
    if (sub === 0) {
      document.querySelectorAll('.beat-led').forEach((led) => {
        led.classList.toggle('is-lit', Number(led.dataset.beat) === beat);
      });
      const bc = $('bar-counter');
      bc.textContent = `小节 ${bar}`;
      bc.classList.toggle('is-four-mark', fourBarMark);
    }
  };
  metro.onChordChange = (chordName) => {
    const badge = $('dock-chord-badge');
    if (chordName) {
      badge.textContent = chordName;
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  };

  // Tuner callbacks
  tuner.onStatus = (status, msg) => {
    state.tuner.isRunning = status === 'listening';
    state.tuner.statusMsg = msg;
    if (state.view === 'tuner') render();
  };
  tuner.onReading = (reading) => {
    state.tuner.reading = reading;
    if (state.view !== 'tuner') return;
    // Fast DOM update without re-rendering whole view every frame
    const noteEl = $('tuner-note-big');
    const freqEl = $('tuner-freq');
    const hintEl = $('tuner-hint');
    const needle = $('tuner-needle-group');
    if (!noteEl || !needle) return;
    if (!reading) return;
    const isTuned = Math.abs(reading.stringCents) <= 4;
    const cents = Math.max(-50, Math.min(50, reading.stringCents));
    const deg = (cents / 50) * 68;
    needle.setAttribute('transform', `rotate(${deg.toFixed(1)} 160 155)`);
    needle.querySelector('line').setAttribute('stroke', isTuned ? '#2ecc71' : '#e6993e');
    noteEl.textContent = reading.fullName;
    noteEl.className = `tuner-note-big ${isTuned ? 'is-tuned' : ''}`;
    freqEl.textContent = `${reading.freq.toFixed(1)} Hz · 目标 ${reading.targetFreq.toFixed(1)} Hz (${reading.targetStringLabel})`;
    if (isTuned) {
      hintEl.textContent = `✅ 音准极佳！(${reading.targetStringLabel})`;
      hintEl.className = 'tuner-hint is-tuned';
    } else if (reading.stringCents > 0) {
      hintEl.textContent = `偏高 +${reading.stringCents} cents · 稍微松一点琴钮`;
      hintEl.className = 'tuner-hint is-sharp';
    } else {
      hintEl.textContent = `偏低 ${reading.stringCents} cents · 稍微拧紧琴钮`;
      hintEl.className = 'tuner-hint is-flat';
    }
    document.querySelectorAll('.peg-btn').forEach((p) => {
      const idx = Number(p.dataset.playString);
      p.classList.toggle('is-target', idx === reading.targetStringIdx);
      p.classList.toggle('is-tuned', idx === reading.targetStringIdx && isTuned);
    });
  };

  // Delegated click handler on document for wikilinks & BPM chips anywhere (including Drawer!)
  document.addEventListener('click', (e) => {
    // Close trainer popover when clicking outside
    if (!e.target.closest('.trainer-wrap')) {
      $('trainer-popover').hidden = true;
    }

    const wl = e.target.closest('[data-wikilink]');
    if (wl) {
      openDrawerForLink(wl.dataset.wikilink);
      return;
    }

    const bpmBtn = e.target.closest('[data-apply-bpm]');
    if (bpmBtn) {
      const b = Number(bpmBtn.dataset.applyBpm);
      applyBpm(b, false);
      showToast(`节拍器已设置为 ${b} BPM`);
      return;
    }

    const strumBtn = e.target.closest('[data-strum-chord]');
    if (strumBtn) {
      const chord = getChordByName(strumBtn.dataset.strumChord);
      const capo = Number(strumBtn.dataset.strumCapo) || 0;
      if (chord) playChordStrum(getChordFreqs(chord, capo), 'down');
      return;
    }
  });

  // View container click delegation
  $('view-container').addEventListener('click', async (e) => {
    // Today day navigation
    const dayPill = e.target.closest('[data-select-day]');
    if (dayPill) {
      state.selectedDayIdx = Number(dayPill.dataset.selectDay);
      render();
      return;
    }
    if (e.target.closest('#btn-prev-day')) {
      if (state.selectedDayIdx > 0) state.selectedDayIdx -= 1;
      else if (state.selectedWeek > 1) { state.selectedWeek -= 1; state.selectedDayIdx = 6; }
      render();
      return;
    }
    if (e.target.closest('#btn-next-day')) {
      if (state.selectedDayIdx < 6) state.selectedDayIdx += 1;
      else if (state.selectedWeek < 24) { state.selectedWeek += 1; state.selectedDayIdx = 0; }
      render();
      return;
    }
    if (e.target.closest('#btn-jump-current')) {
      const pos = findFirstIncompleteDay();
      state.selectedWeek = pos.week;
      state.selectedDayIdx = pos.dayIdx;
      render();
      showToast(`已跳至 W${String(pos.week).padStart(2, '0')} 第 ${pos.dayIdx + 1} 天`);
      return;
    }
    const modeBtn = e.target.closest('[data-busy-mode]');
    if (modeBtn) {
      state.busyMode = modeBtn.dataset.busyMode === '1';
      render();
      return;
    }
    const timerBtn = e.target.closest('[data-start-timer]');
    if (timerBtn) {
      toggleTaskTimer(
        Number(timerBtn.dataset.startTimer),
        Number(timerBtn.dataset.timerMin) || 10,
        timerBtn.dataset.timerLabel,
        timerBtn.dataset.timerBpm ? Number(timerBtn.dataset.timerBpm) : null
      );
      return;
    }

    // Songs view actions
    const openSong = e.target.closest('[data-open-song]');
    if (openSong) {
      state.selectedSongOrder = Number(openSong.dataset.openSong);
      render();
      document.querySelector('.main-area').scrollTop = 0;
      return;
    }
    if (e.target.closest('#btn-back-songs')) {
      state.selectedSongOrder = null;
      render();
      return;
    }
    const speedBtn = e.target.closest('[data-song-speed]');
    if (speedBtn) {
      metro.setGroove(speedBtn.dataset.songGroove);
      $('dock-groove-select').value = speedBtn.dataset.songGroove;
      applyBpm(Number(speedBtn.dataset.songSpeed), false);
      showToast(`已载入 ${speedBtn.dataset.songSpeed} BPM 与推荐摇滚鼓机`);
      return;
    }
    const songPlayBtn = e.target.closest('[data-song-play]');
    if (songPlayBtn) {
      metro.setGroove(songPlayBtn.dataset.songGroove);
      $('dock-groove-select').value = songPlayBtn.dataset.songGroove;
      applyBpm(Number(songPlayBtn.dataset.songPlay), true);
      syncPlayButtonUi(true);
      return;
    }

    // Fretboard actions
    const fbTab = e.target.closest('[data-fb-tab]');
    if (fbTab) {
      state.fretboard.tab = fbTab.dataset.fbTab;
      render();
      return;
    }
    if (e.target.closest('#fb-toggle-65')) { state.fretboard.only65 = !state.fretboard.only65; render(); return; }
    if (e.target.closest('#fb-toggle-nat')) { state.fretboard.onlyNatural = !state.fretboard.onlyNatural; render(); return; }
    if (e.target.closest('#fb-toggle-32')) { state.fretboard.highlight3to2 = !state.fretboard.highlight3to2; render(); return; }
    if (e.target.closest('#fb-clear-note')) { state.fretboard.selectedNote = null; render(); return; }
    if (e.target.closest('#fb-toggle-quiz')) {
      state.fretboard.quizActive = !state.fretboard.quizActive;
      state.fretboard.selectedNote = null;
      state.fretboard.quizFeedback = null;
      if (state.fretboard.quizActive) {
        state.fretboard.quizQuestion = generateNoteQuizQuestion(state.fretboard.quizMode);
        playPluck(state.fretboard.quizQuestion.freq, 1.5, 0.35);
      }
      render();
      return;
    }
    if (e.target.closest('#fb-quiz-play') && state.fretboard.quizQuestion) {
      playPluck(state.fretboard.quizQuestion.freq, 1.5, 0.38);
      return;
    }
    const quizAns = e.target.closest('[data-quiz-ans]');
    if (quizAns && state.fretboard.quizQuestion && !state.fretboard.quizFeedback) {
      const picked = quizAns.dataset.quizAns;
      const ok = picked === state.fretboard.quizQuestion.correctName;
      state.fretboard.quizFeedback = { picked, ok };
      state.fretboard.quizTotal += 1;
      if (ok) {
        state.fretboard.quizCorrect += 1;
        state.fretboard.quizStreak += 1;
        playPluck(state.fretboard.quizQuestion.freq, 1.4, 0.35);
      } else {
        state.fretboard.quizStreak = 0;
      }
      render();
      return;
    }
    if (e.target.closest('#fb-quiz-next')) {
      state.fretboard.quizFeedback = null;
      state.fretboard.quizQuestion = generateNoteQuizQuestion(state.fretboard.quizMode);
      playPluck(state.fretboard.quizQuestion.freq, 1.4, 0.35);
      render();
      return;
    }

    const chordCat = e.target.closest('[data-chord-cat]');
    if (chordCat) { state.fretboard.chordCategory = chordCat.dataset.chordCat; render(); return; }
    const selectChord = e.target.closest('[data-select-chord]');
    if (selectChord) {
      state.fretboard.chordName = selectChord.dataset.selectChord;
      const c = getChordByName(state.fretboard.chordName);
      if (c) playChordStrum(getChordFreqs(c, state.fretboard.capo), 'down');
      render();
      return;
    }

    const cagedChip = e.target.closest('[data-caged-shape]');
    if (cagedChip) {
      const s = cagedChip.dataset.cagedShape;
      const arr = state.fretboard.cagedShapes;
      if (arr.includes(s)) state.fretboard.cagedShapes = arr.filter((x) => x !== s);
      else state.fretboard.cagedShapes = [...arr, s];
      render();
      return;
    }

    const pentBox = e.target.closest('[data-pent-box]');
    if (pentBox) { state.fretboard.pentBox = pentBox.dataset.pentBox; render(); return; }
    if (e.target.closest('#fb-pent-blue')) { state.fretboard.pentBlue = !state.fretboard.pentBlue; render(); return; }
    if (e.target.closest('#fb-pent-focus')) { state.fretboard.pentFocus = !state.fretboard.pentFocus; render(); return; }
    if (e.target.closest('#fb-pent-rel')) { state.fretboard.pentShowRelMajor = !state.fretboard.pentShowRelMajor; render(); return; }
    if (e.target.closest('#fb-backing-toggle')) {
      const sel = $('fb-backing-select');
      const trackId = sel ? sel.value : state.backingTrackId;
      if (metro.isPlaying && state.backingTrackId !== 'none') {
        metro.stop();
        syncPlayButtonUi(false);
      } else {
        const finalId = trackId === 'none' ? 'am_jam' : trackId;
        state.backingTrackId = finalId;
        metro.setBackingTrack(finalId);
        $('dock-groove-select').value = metro.grooveId;
        applyBpm(metro.bpm, true);
        syncPlayButtonUi(true);
      }
      render();
      return;
    }

    // SVG Fretboard click (plays Karplus-Strong note + octave inspector)
    const fretEl = e.target.closest('[data-fret-string][data-fret-num]');
    if (fretEl) {
      const sIdx = Number(fretEl.dataset.fretString);
      const fNum = Number(fretEl.dataset.fretNum);
      const info = getFretNoteInfo(sIdx, fNum);
      playPluck(info.freq, 1.7, 0.44);
      state.fretboard.lastClicked = { stringIdx: sIdx, fret: fNum };
      if (state.fretboard.tab === 'notes' && !state.fretboard.quizActive) {
        state.fretboard.selectedNote = { stringIdx: sIdx, fret: fNum };
      }
      render();
      return;
    }

    // Tuner actions
    if (e.target.closest('#tuner-toggle-btn')) {
      if (tuner.isRunning) {
        tuner.stop();
        state.tuner.isRunning = false;
        state.tuner.reading = null;
        render();
      } else {
        tuner.capo = state.tuner.capo;
        await tuner.start();
      }
      return;
    }
    const pegBtn = e.target.closest('[data-play-string]');
    if (pegBtn) {
      const midi = Number(pegBtn.dataset.stringMidi);
      playPluck(midiToFreq(midi), 2.4, 0.52);
      return;
    }

    // Roadmap jump to week/day
    const jumpEl = e.target.closest('[data-jump-week]');
    if (jumpEl) {
      state.selectedWeek = Number(jumpEl.dataset.jumpWeek);
      state.selectedDayIdx = Number(jumpEl.dataset.jumpDay) || 0;
      switchView('today');
      return;
    }

    // Library document selector
    const docBtn = e.target.closest('[data-select-doc]');
    if (docBtn) {
      state.selectedDocPath = docBtn.dataset.selectDoc;
      render();
      document.querySelector('.main-area').scrollTop = 0;
      return;
    }
  });

  // Change handler for checkboxes & selects inside views
  $('view-container').addEventListener('change', async (e) => {
    const t = e.target;

    if (t.id === 'select-week') {
      state.selectedWeek = Number(t.value);
      state.selectedDayIdx = 0;
      render();
      return;
    }
    if (t.id === 'tuner-capo-select') {
      state.tuner.capo = Number(t.value) || 0;
      tuner.capo = state.tuner.capo;
      render();
      return;
    }
    if (t.id === 'fb-quiz-mode') {
      state.fretboard.quizMode = t.value;
      state.fretboard.quizFeedback = null;
      state.fretboard.quizQuestion = generateNoteQuizQuestion(state.fretboard.quizMode);
      render();
      return;
    }
    if (t.id === 'fb-capo-slider') {
      state.fretboard.capo = Number(t.value) || 0;
      render();
      return;
    }
    if (t.id === 'fb-caged-root') {
      state.fretboard.cagedRootPc = Number(t.value) || 0;
      render();
      return;
    }
    if (t.id === 'fb-pent-root') {
      state.fretboard.pentRootPc = Number(t.value) || 9;
      render();
      return;
    }
    if (t.id === 'fb-backing-select') {
      state.backingTrackId = t.value;
      metro.setBackingTrack(t.value);
      $('dock-groove-select').value = metro.grooveId;
      applyBpm(metro.bpm, false);
      render();
      return;
    }

    // Weekly plan task / review checkbox
    if (t.dataset.taskLine !== undefined) {
      const week = state.vault.weeklyPlans.find((w) => w.week === state.selectedWeek);
      if (!week) return;
      const lineIdx = Number(t.dataset.taskLine);
      let next = toggleLineCheckbox(week.file.content, lineIdx, t.checked);
      const patched = recomputeAndPatchWeeklyFrontmatter(next);
      await saveVaultFile(week.path, patched.content, `已同步 ${week.name}.md（已完成 ${patched.daysCompleted}/7 天）`);
      render();
      return;
    }

    // Overview startup checklist checkbox
    if (t.dataset.overviewLine !== undefined && state.vault.overview) {
      const ov = state.vault.overview;
      const next = toggleLineCheckbox(ov.file.content, Number(t.dataset.overviewLine), t.checked);
      await saveVaultFile(ov.path, next, '已同步雅马哈电箱琴起步清单');
      render();
      return;
    }

    // Song milestone checkbox
    if (t.dataset.songCheckLine !== undefined && t.dataset.songPath) {
      const file = state.vault.byPath.get(t.dataset.songPath);
      if (!file) return;
      let next = toggleLineCheckbox(file.content, Number(t.dataset.songCheckLine), t.checked);
      const autoStatus = computeSongAutoStatus(next);
      next = patchFrontmatterField(next, 'status', autoStatus);
      await saveVaultFile(file.path, next, `已同步曲目进度（${autoStatus}）`);
      render();
      return;
    }

    // Song manual status dropdown
    if (t.id === 'song-status-select' && t.dataset.songPath) {
      const file = state.vault.byPath.get(t.dataset.songPath);
      if (!file) return;
      const next = patchFrontmatterField(file.content, 'status', t.value);
      await saveVaultFile(file.path, next, `曲目状态已更新为「${t.value}」`);
      render();
      return;
    }
  });

  // Live capo slider feedback
  $('view-container').addEventListener('input', (e) => {
    if (e.target.id === 'fb-capo-slider') {
      state.fretboard.capo = Number(e.target.value) || 0;
      render();
    }
  });

  // Forms (Check-in & Weekly Summary)
  $('view-container').addEventListener('submit', async (e) => {
    if (e.target.id === 'checkin-form') {
      e.preventDefault();
      const week = state.vault.weeklyPlans.find((w) => w.week === state.selectedWeek);
      const lineIdx = Number(e.target.dataset.line);
      if (!week || lineIdx < 0) return;

      const date = $('ci-date').value;
      const duration = $('ci-duration').value;
      const bpm = $('ci-bpm').value;
      const notes = $('ci-notes').value;

      let next = updateCheckInLine(week.file.content, lineIdx, { date, duration, bpm, notes });
      const patched = recomputeAndPatchWeeklyFrontmatter(next);
      const ok = await saveVaultFile(
        week.path,
        patched.content,
        `🎉 打卡已保存！W${String(week.week).padStart(2, '0')} 已完成 ${patched.daysCompleted}/7 天`
      );
      if (ok) state.accumulatedSec = 0;
      render();
      return;
    }

    if (e.target.id === 'summary-form') {
      e.preventDefault();
      const week = state.vault.weeklyPlans.find((w) => w.week === state.selectedWeek);
      const lineIdx = Number(e.target.dataset.line);
      if (!week || lineIdx < 0) return;
      const next = updateWeeklySummaryLine(week.file.content, lineIdx, $('week-summary-input').value);
      await saveVaultFile(week.path, next, '本周总结已同步至 Obsidian');
      render();
    }
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.code === 'Space') {
      e.preventDefault();
      const playing = metro.toggle();
      syncPlayButtonUi(playing);
    } else if (e.key === '[') {
      applyBpm(metro.bpm - 4);
    } else if (e.key === ']') {
      applyBpm(metro.bpm + 4);
    } else if (e.key === 'Escape') {
      closeDrawer();
      closeIpadModal();
      closeGithubModal();
      $('trainer-popover').hidden = true;
    }
  });
}

// Bootstrap
async function boot() {
  registerServiceWorker();
  bindEvents();
  state.runtimeMode = await detectRuntimeMode();
  applyModeUiVisibility();
  await loadVault();
  if (state.runtimeMode === 'local') {
    fetchNetworkInfo();
  } else if (navigator.onLine && isGithubConfigured(state.githubConfig) && state.vault) {
    flushDirtyFilesToGithub({ silent: true });
  }
}

boot();
