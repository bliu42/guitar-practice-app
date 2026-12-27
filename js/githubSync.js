// GitHub REST API Bidirectional 3-Way Sync Engine (Zero-Git, Pure Browser ES Module)
// Uses UTF-8 safe Base64 and exact Git blob SHA-1 with pure-JS fallback for non-HTTPS LAN HTTP.

const CONFIG_KEY = 'guitar_github_cfg_v1';
const API_BASE = 'https://api.github.com';

export function loadGithubConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { owner: '', repo: 'guitar-plan-notes', branch: 'main', token: '' };
    const parsed = JSON.parse(raw);
    return {
      owner: String(parsed.owner || '').trim(),
      repo: String(parsed.repo || 'guitar-plan-notes').trim(),
      branch: String(parsed.branch || 'main').trim() || 'main',
      token: String(parsed.token || '').trim()
    };
  } catch {
    return { owner: '', repo: 'guitar-plan-notes', branch: 'main', token: '' };
  }
}

export function saveGithubConfig(cfg) {
  const clean = {
    owner: String(cfg?.owner || '').trim(),
    repo: String(cfg?.repo || '').trim(),
    branch: String(cfg?.branch || 'main').trim() || 'main',
    token: String(cfg?.token || '').trim()
  };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(clean));
  return clean;
}

export function isGithubConfigured(cfg) {
  return Boolean(cfg && cfg.owner && cfg.repo && cfg.token);
}

// ==========================================
// UTF-8 Safe Base64 Helpers
// ==========================================

export function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str || '');
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUtf8(b64) {
  const cleaned = String(b64 || '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

// ==========================================
// Pure-JS SHA-1 Fallback (for non-secure LAN HTTP where crypto.subtle is absent)
// ==========================================

function sha1BytesFallback(msgBytes) {
  const len = msgBytes.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msgBytes, 0);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  const rotl = (x, n) => (x << n) | (x >>> (32 - n));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 80; t++) {
      w[t] = rotl(w[t - 3] ^ w[t - 8] ^ w[t - 14] ^ w[t - 16], 1);
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let t = 0; t < 80; t++) {
      let f, k;
      if (t < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (t < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (t < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const temp = (rotl(a, 5) + f + e + k + w[t]) >>> 0;
      e = d; d = c; c = rotl(b, 30) >>> 0; b = a; a = temp;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }

  return [h0, h1, h2, h3, h4]
    .map((h) => h.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeGitBlobSha(content) {
  const enc = new TextEncoder();
  const body = enc.encode(content || '');
  const header = enc.encode(`blob ${body.length}\0`);
  const full = new Uint8Array(header.length + body.length);
  full.set(header, 0);
  full.set(body, header.length);

  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const hashBuf = await crypto.subtle.digest('SHA-1', full);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return sha1BytesFallback(full);
}

// ==========================================
// GitHub REST API Helpers
// ==========================================

function encodeRepoPath(relPath) {
  return String(relPath || '')
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

function buildHeaders(cfg, hasJsonBody = false) {
  const h = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cfg.token}`,
    'X-GitHub-Api-Version': '2022-11-28'
  };
  if (hasJsonBody) h['Content-Type'] = 'application/json';
  return h;
}

async function ghFetch(cfg, path, options = {}) {
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, {
    ...options,
    cache: 'no-store',
    headers: {
      ...buildHeaders(cfg, Boolean(options.body)),
      ...(options.headers || {})
    }
  });
  return res;
}

function splitPathMeta(relPath) {
  const clean = String(relPath || '').replace(/\\/g, '/');
  const idx = clean.lastIndexOf('/');
  const folder = idx >= 0 ? clean.slice(0, idx) : '';
  const fileName = idx >= 0 ? clean.slice(idx + 1) : clean;
  const name = fileName.replace(/\.md$/i, '');
  return { path: clean, folder, name };
}

export async function testGithubConnection(cfg) {
  if (!isGithubConfigured(cfg)) {
    return { ok: false, error: '请填写完整的 GitHub 用户名、仓库名和 Token' };
  }
  try {
    const res = await ghFetch(cfg, `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`);
    if (!res.ok) {
      if (res.status === 401) return { ok: false, error: 'Token 无效或已过期 (HTTP 401)' };
      if (res.status === 404) return { ok: false, error: '未找到该仓库或 Token 无权访问 (HTTP 404)' };
      return { ok: false, error: `连接失败 (HTTP ${res.status})` };
    }
    const data = await res.json();
    return {
      ok: true,
      private: Boolean(data.private),
      defaultBranch: data.default_branch || 'main',
      fullName: data.full_name || `${cfg.owner}/${cfg.repo}`
    };
  } catch (err) {
    return { ok: false, error: `网络错误：${err.message}` };
  }
}

export async function fetchRemoteTree(cfg) {
  const branch = encodeURIComponent(cfg.branch || 'main');
  const res = await ghFetch(
    cfg,
    `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/trees/${branch}?recursive=1`
  );
  // Empty repository returns 404 or 409
  if (res.status === 404 || res.status === 409) {
    return new Map();
  }
  if (!res.ok) {
    throw new Error(`读取云端目录失败 (HTTP ${res.status})`);
  }
  const data = await res.json();
  const map = new Map();
  for (const item of data.tree || []) {
    if (item.type === 'blob' && item.path && item.path.toLowerCase().endsWith('.md')) {
      map.set(item.path, item.sha);
    }
  }
  return map;
}

export async function fetchRemoteBlob(cfg, sha) {
  const res = await ghFetch(
    cfg,
    `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/git/blobs/${sha}`
  );
  if (!res.ok) {
    throw new Error(`读取云端笔记失败 (HTTP ${res.status})`);
  }
  const data = await res.json();
  if (data.encoding === 'base64') {
    return base64ToUtf8(data.content);
  }
  return String(data.content || '');
}

async function probeRemoteFileSha(cfg, relPath) {
  const branch = encodeURIComponent(cfg.branch || 'main');
  const encoded = encodeRepoPath(relPath);
  const res = await ghFetch(
    cfg,
    `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encoded}?ref=${branch}`
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`检查云端文件版本失败 (HTTP ${res.status})`);
  const data = await res.json();
  return data.sha || null;
}

export async function putRemoteFile(cfg, relPath, content, existingSha = null, message = null) {
  const encoded = encodeRepoPath(relPath);
  const bodyObj = {
    message: message || `sync: ${relPath}`,
    content: utf8ToBase64(content),
    branch: cfg.branch || 'main'
  };
  if (existingSha) bodyObj.sha = existingSha;

  const res = await ghFetch(
    cfg,
    `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encoded}`,
    {
      method: 'PUT',
      body: JSON.stringify(bodyObj)
    }
  );

  if (res.status === 409 || res.status === 422) {
    return { ok: false, conflict: true, status: res.status };
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`上传 ${relPath} 失败 (HTTP ${res.status}): ${errText.slice(0, 120)}`);
  }
  const data = await res.json();
  return {
    ok: true,
    conflict: false,
    sha: data.content?.sha || null
  };
}

export async function syncPushSingleFile(cfg, relPath, content, knownSha = null) {
  let sha = knownSha;
  if (!sha) {
    sha = await probeRemoteFileSha(cfg, relPath);
  }
  const result = await putRemoteFile(cfg, relPath, content, sha, `practice sync: ${relPath}`);
  return result;
}

// ==========================================
// High-Level Bidirectional / Force Sync Flows
// ==========================================

export async function smartBidirectionalSync(cfg, { localFiles, baseShaMap, writeLocalFile, onProgress }) {
  if (onProgress) onProgress('正在获取 GitHub 仓库文件目录...');
  const remoteMap = await fetchRemoteTree(cfg);
  const localMap = new Map();
  for (const f of localFiles || []) {
    localMap.set(f.path, f);
  }

  const allPaths = Array.from(new Set([...localMap.keys(), ...remoteMap.keys()])).sort();
  let pushed = 0;
  let pulled = 0;
  let skipped = 0;
  const conflicts = [];
  const updatedBaseShas = new Map(baseShaMap || []);

  for (let i = 0; i < allPaths.length; i++) {
    const p = allPaths[i];
    const local = localMap.get(p) || null;
    const remoteSha = remoteMap.get(p) || null;
    const baseSha = updatedBaseShas.get(p) || null;
    const localSha = local ? await computeGitBlobSha(local.content) : null;

    if (localSha && remoteSha && localSha === remoteSha) {
      updatedBaseShas.set(p, remoteSha);
      skipped++;
      continue;
    }

    // Only exists locally -> push
    if (local && !remoteSha) {
      if (onProgress) onProgress(`上传新笔记 (${i + 1}/${allPaths.length}): ${p}`);
      const res = await putRemoteFile(cfg, p, local.content, null, `init: ${p}`);
      if (res.ok && res.sha) {
        updatedBaseShas.set(p, res.sha);
        pushed++;
      } else if (res.conflict) {
        conflicts.push({ path: p, localContent: local.content, remoteSha: null });
      }
      continue;
    }

    // Only exists remotely -> pull
    if (!local && remoteSha) {
      if (onProgress) onProgress(`拉取新笔记 (${i + 1}/${allPaths.length}): ${p}`);
      const content = await fetchRemoteBlob(cfg, remoteSha);
      const meta = splitPathMeta(p);
      await writeLocalFile({ ...meta, content, mtime: new Date().toISOString() }, remoteSha);
      updatedBaseShas.set(p, remoteSha);
      pulled++;
      continue;
    }

    // Both exist and differ: 3-way check against baseSha
    if (baseSha && localSha !== baseSha && remoteSha === baseSha) {
      if (onProgress) onProgress(`上传本地修改 (${i + 1}/${allPaths.length}): ${p}`);
      const res = await putRemoteFile(cfg, p, local.content, remoteSha, `sync: ${p}`);
      if (res.ok && res.sha) {
        updatedBaseShas.set(p, res.sha);
        pushed++;
      } else if (res.conflict) {
        conflicts.push({ path: p, localContent: local.content, remoteSha });
      }
      continue;
    }

    if (baseSha && remoteSha !== baseSha && localSha === baseSha) {
      if (onProgress) onProgress(`拉取云端更新 (${i + 1}/${allPaths.length}): ${p}`);
      const content = await fetchRemoteBlob(cfg, remoteSha);
      const meta = splitPathMeta(p);
      await writeLocalFile({ ...meta, content, mtime: new Date().toISOString() }, remoteSha);
      updatedBaseShas.set(p, remoteSha);
      pulled++;
      continue;
    }

    // Conflict: both changed (or no baseSha yet)
    conflicts.push({ path: p, localContent: local.content, remoteSha });
  }

  return { pushed, pulled, skipped, conflicts, updatedBaseShas };
}

export async function forcePushAllToGithub(cfg, localFiles, onProgress) {
  if (onProgress) onProgress('正在对比云端仓库...');
  const remoteMap = await fetchRemoteTree(cfg);
  const updatedBaseShas = new Map();
  let pushed = 0;
  let skipped = 0;

  for (let i = 0; i < localFiles.length; i++) {
    const f = localFiles[i];
    const remoteSha = remoteMap.get(f.path) || null;
    const localSha = await computeGitBlobSha(f.content);
    if (remoteSha && localSha === remoteSha) {
      updatedBaseShas.set(f.path, remoteSha);
      skipped++;
      continue;
    }
    if (onProgress) onProgress(`正在上传 (${i + 1}/${localFiles.length}): ${f.path}`);
    const res = await putRemoteFile(cfg, f.path, f.content, remoteSha, `push: ${f.path}`);
    if (res.ok && res.sha) {
      updatedBaseShas.set(f.path, res.sha);
      pushed++;
    } else {
      throw new Error(`上传冲突：${f.path}，请先刷新云端目录`);
    }
  }
  return { pushed, skipped, updatedBaseShas };
}

export async function forcePullAllFromGithub(cfg, writeLocalFile, onProgress) {
  if (onProgress) onProgress('正在获取 GitHub 仓库全部笔记列表...');
  const remoteMap = await fetchRemoteTree(cfg);
  const entries = Array.from(remoteMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  const updatedBaseShas = new Map();
  let pulled = 0;

  for (let i = 0; i < entries.length; i++) {
    const [p, sha] = entries[i];
    if (onProgress) onProgress(`正在下载 (${i + 1}/${entries.length}): ${p}`);
    const content = await fetchRemoteBlob(cfg, sha);
    const meta = splitPathMeta(p);
    await writeLocalFile({ ...meta, content, mtime: new Date().toISOString() }, sha);
    updatedBaseShas.set(p, sha);
    pulled++;
  }
  return { pulled, updatedBaseShas };
}
