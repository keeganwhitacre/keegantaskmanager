import { state, savePending, buildSyncPayload, applySyncPayload, on, emit } from './state.js';

const OUTBOX_KEY = 'kw_sync_outbox_v1';
const own = (object, key) => Object.hasOwn(object, key);

let outbox = [];
let previousTasks = new Map();
let previousCategories;
let syncing = null;
let requested = false;
let timer;
let retryTimer;
let localSaveFailed = false;
let lastSyncedGist = '';

function connection() {
  const { ghToken, ghGistId } = state.settings;
  return ghToken && ghGistId ? {
    id: ghGistId,
    token: ghToken,
    url: 'https://api.github.com/gists/' + encodeURIComponent(ghGistId),
    headers: {
      Authorization: 'token ' + ghToken,
      'Content-Type': 'application/json',
      Accept: 'application/vnd.github.v3+json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  } : null;
}

function showSync(status, detail = '') {
  const indicator = document.getElementById('syncBar');
  document.getElementById('syncMsg').textContent = {
    local: 'Saved locally', syncing: 'Syncing…', synced: 'Synced', error: 'Saved locally', storage: 'Local save failed',
  }[status];
  indicator.dataset.status = status;
  indicator.title = detail;
}

function restingStatus() {
  if (localSaveFailed) return showSync('storage', 'Keep this page open and free up browser storage.');
  if (connection()?.id === lastSyncedGist && !outbox.length && navigator.onLine) return showSync('synced');
  showSync('local', connection() ? 'Changes will sync when connected.' : 'GitHub sync is off.');
}

function storeOutbox() {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox));
  } catch {
    localSaveFailed = true;
    restingStatus();
    return false;
  }
  localSaveFailed = false;
  savePending(outbox.length > 0);
  return true;
}

function tasksById(tasks) {
  return new Map(tasks.map(task => [task.id, task]));
}

function captureLocalChanges() {
  const tasks = tasksById(state.tasks);
  const changes = [];
  for (const [id, task] of tasks) {
    const before = previousTasks.get(id);
    const keys = before && [...new Set([...Object.keys(before), ...Object.keys(task)])]
      .filter(key => JSON.stringify(before[key]) !== JSON.stringify(task[key]));
    if (!before || keys.length) changes.push({ id, task, keys });
  }
  for (const id of previousTasks.keys()) {
    if (!tasks.has(id)) changes.push({ id, task: null });
  }
  const categories = state.settings.customCats;
  const categoriesChanged = JSON.stringify(categories) !== JSON.stringify(previousCategories);
  previousTasks = tasks;
  previousCategories = categories;
  if (!changes.length && !categoriesChanged) return;
  outbox.push({ changes, ...(categoriesChanged ? { categories } : {}) });
  storeOutbox();
}

function mergePayload(payload, batches) {
  const base = Array.isArray(payload) ? { tasks: payload } : payload;
  let tasks = tasksById(base.tasks);
  const settings = { ...base.settings };
  for (const batch of batches) {
    const added = new Map();
    for (const { id, task, keys } of batch.changes) {
      if (!task) {
        tasks.delete(id);
      } else if (!tasks.has(id)) {
        added.set(id, task);
      } else if (!keys) {
        tasks.set(id, task);
      } else {
        const updated = { ...tasks.get(id) };
        for (const key of keys) {
          if (own(task, key)) updated[key] = task[key];
          else delete updated[key];
        }
        tasks.set(id, updated);
      }
    }
    if (added.size) tasks = new Map([...added, ...tasks]);
    if (own(batch, 'categories')) settings.customCats = batch.categories;
  }
  return { ...base, tasks: [...tasks.values()], settings };
}

function acceptPayload(payload) {
  const beforeTasks = state.tasks;
  const beforeCategories = state.settings.customCats;
  applySyncPayload(mergePayload(payload, outbox));
  previousTasks = tasksById(state.tasks);
  previousCategories = state.settings.customCats;
  if (JSON.stringify(beforeTasks) !== JSON.stringify(state.tasks)
    || JSON.stringify(beforeCategories) !== JSON.stringify(previousCategories)) emit('data-pulled');
}

function initSync() {
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(OUTBOX_KEY)); } catch {}
  if (Array.isArray(stored)) {
    outbox = stored;
    if (outbox.length) acceptPayload(buildSyncPayload());
  } else if (state.pendingSync || !connection()) {
    // Older builds only recorded a boolean. Recover their local copies by ID.
    outbox = [{
      changes: state.tasks.map(task => ({ id: task.id, task })),
      ...(state.settings.customCats ? { categories: state.settings.customCats } : {}),
    }].filter(batch => batch.changes.length || own(batch, 'categories'));
    storeOutbox();
  }
  previousTasks = tasksById(state.tasks);
  previousCategories = state.settings.customCats;
  restingStatus();
}

async function loadGist(config) {
  const response = await fetch(config.url, { headers: config.headers, cache: 'no-store' });
  if (!response.ok) throw new Error('GitHub returned ' + response.status + '.');
  const gist = await response.json();
  const file = gist.files?.['tasks.json'];
  if (!file) return { tasks: [] };
  let content = file.content;
  if (file.truncated) {
    const url = new URL(file.raw_url);
    if (url.origin !== 'https://gist.githubusercontent.com') throw new Error('Unexpected GitHub file URL.');
    const raw = await fetch(url, { cache: 'no-store' });
    if (!raw.ok) throw new Error('Could not read the full task file.');
    content = await raw.text();
  }
  const payload = JSON.parse(content);
  if (!Array.isArray(payload) && !Array.isArray(payload?.tasks)) throw new Error('The sync file is invalid.');
  return payload;
}

function stillConnected(config) {
  const current = connection();
  return config.id === current?.id && config.token === current.token;
}

async function syncRound(config) {
  showSync('syncing');
  const remote = await loadGist(config);
  if (!stillConnected(config)) return;
  const count = outbox.length;
  const merged = mergePayload(remote, outbox);
  if (count) {
    const response = await fetch(config.url, {
      method: 'PATCH',
      headers: config.headers,
      body: JSON.stringify({ files: { 'tasks.json': {
        content: JSON.stringify({ ...merged, updated: new Date().toISOString() }, null, 2),
      } } }),
    });
    if (!response.ok) throw new Error('GitHub returned ' + response.status + '.');
    if (!stillConnected(config)) return;
    outbox.splice(0, count);
    storeOutbox();
  }
  lastSyncedGist = config.id;
  acceptPayload(merged);
}

function ghFetch() {
  clearTimeout(timer);
  clearTimeout(retryTimer);
  requested = true;
  if (syncing) return syncing;
  syncing = (async () => {
    while (requested) {
      requested = false;
      const config = connection();
      if (!config || !navigator.onLine) break;
      try {
        await syncRound(config);
      } catch (error) {
        if (stillConnected(config)) {
          showSync('error', error.message + ' Tap Sync to retry.');
          retryTimer = setTimeout(ghFetch, 30000);
          return;
        }
      }
    }
    restingStatus();
  })().finally(() => { syncing = null; if (requested) ghFetch(); });
  return syncing;
}

function ghPush() {
  captureLocalChanges();
  if (!connection() || !navigator.onLine) { restingStatus(); return; }
  restingStatus();
  clearTimeout(timer);
  timer = setTimeout(ghFetch, 900);
}

async function testGhConnection() {
  const config = connection();
  if (!config) return false;
  try { await loadGist(config); return stillConnected(config); } catch { return false; }
}

on('request-sync', ghPush);
window.addEventListener('online', ghFetch);
window.addEventListener('offline', restingStatus);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && connection()) ghFetch();
});

export { ghFetch, ghPush, initSync, restingStatus, testGhConnection };
