import { KEYS, CAT_LABEL, state, uid, esc, fmtShort, showToast, on, loadLocal, saveLocal, saveSettings } from './state.js';
import { ghFetch, ghPush, initSync, restingStatus, testGhConnection } from './sync.js';
import { createWorkspace } from './workspace.js';

const byId = id => document.getElementById(id);
const viewNames = { finished: 'Finished', today: 'Today', upcoming: 'Upcoming' };
const viewOrder = Object.keys(viewNames);
const categoryLabels = { work: 'Work', personal: 'Personal' };
const legacyCategoryGroups = { manuscript: 'work', lab: 'work', phd: 'work', conf: 'work', bel: 'personal', hobby: 'personal' };
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const taskList = byId('taskList');
const taskScroll = byId('taskScroll');
const rowGestureMenu = byId('rowGestureMenu');
const rowGestureShade = byId('rowGestureShade');
const desktopWorkspace = matchMedia('(min-width: 768px) and (pointer: fine)');
const tasksView = byId('tasksView');
const nav = document.querySelector('.glass-nav-wrap');
const dock = nav.querySelector('.glass-panel');
const mobileLayout = matchMedia('(max-width: 767px)');
const quickActions = byId('quickActions');
const quickActionsBtn = byId('quickActionsBtn');
const composer = byId('quickAddWrap');
const morphSurface = byId('quickControlMorph');
const quickAddDestinations = ['Today', 'Tomorrow', 'Someday'];
const destinationGlyphs = {
  Today: '<circle cx="8" cy="8" r="3"/><path d="M8 1v2m0 10v2M1 8h2m10 0h2M3 3l1.2 1.2m7.6 7.6L13 13m0-10-1.2 1.2m-7.6 7.6L3 13"/>',
  Tomorrow: '<path d="M2 12h12M4 9a4 4 0 0 1 8 0M8 1v2M2 4l1.5 1.5M14 4l-1.5 1.5"/>',
  Someday: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2 1.5"/>',
  'Pick a date': '<rect x="2" y="3.5" width="12" height="10.5" rx="2"/><path d="M2 7h12M5 2v3m6-3v3"/>',
};
const destinationButton = byId('quickAddDestination');
const destinationPicker = byId('destinationPicker');
const quickAdd = byId('quickAddInput');
const quickAddSubmit = byId('quickAddSubmit');
const quickAddPreview = byId('quickAddPreview');
const batchPreview = byId('quickAddBatch');
const linkInput = byId('taskLinkInput');
const searchWrap = byId('searchWrap');
const filterRow = byId('filterRow');
const search = byId('searchInput');
const titleInput = byId('taskTitleInput');
const finishIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';

let currentView = 'today';
let desktop;
let gestureRow;
let lastTaskScrollTop = 0;
let hiddenCategories = new Set();
try {
  const saved = JSON.parse(localStorage.getItem('kw_hidden_categories_v1'));
  if (Array.isArray(saved)) hiddenCategories = new Set(saved.filter(key => Object.hasOwn(categoryLabels, key)));
} catch {}
let openedSheet = null;
let previousFocus = null;
let editingOrder = false;
let initialTaskFields;
let listTransition;
const renderedTasks = new WeakMap();
let batchTitles = [];
let quickAddDestination = 0;
let displayedCompletion = false;
let shortcutKeysEnabled = true;
try { shortcutKeysEnabled = localStorage.getItem('kw_shortcuts_enabled') !== 'false'; } catch {}

function localISO(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function calendarDate(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return localISO(date);
}

function dateLabel(iso, today, tomorrow) {
  if (iso === today) return 'today';
  if (iso === tomorrow) return 'tomorrow';
  const date = new Date(iso + 'T00:00:00');
  return Number.isFinite(date.getTime()) ? fmtShort(date) : iso;
}

function todayTasks(today) {
  return state.tasks.filter(task => taskView(task, today) === 'today').sort((a, b) =>
    (a.todayOrder ?? -1) - (b.todayOrder ?? -1)
      || Number(b.priority === 'hi') - Number(a.priority === 'hi')
      || (a.due || '9999').localeCompare(b.due || '9999'));
}

function moveTaskInToday(from, to, after = false, visibleRows = taskList.querySelectorAll('.task-wrap')) {
  if (from === to) return;
  const all = todayTasks(localISO());
  const visible = [...visibleRows].map(row => row.dataset.taskId);
  if (!visible.includes(from) || !visible.includes(to)) return;
  const ordered = visible.filter(id => id !== from);
  ordered.splice(ordered.indexOf(to) + Number(after), 0, from);
  const onScreen = new Set(visible);
  const merged = all.map(task => onScreen.has(task.id) ? ordered.shift() : task.id);
  const ranks = new Map(merged.map((id, index) => [id, index]));
  state.tasks = state.tasks.map(task => {
    const rank = ranks.get(task.id);
    return rank === undefined || rank === task.todayOrder ? task : { ...task, todayOrder: rank };
  });
  ghPush();
  saveLocal();
  render();
  [...taskList.querySelectorAll('.task-wrap')].find(row => row.dataset.taskId === from)
    ?.querySelector('.task-reorder')?.focus({ preventScroll: true });
}

function attachReorder(row, handle) {
  const id = row.dataset.taskId;
  let target = null;
  let after = false;
  let pointer = null;
  function clearTarget() {
    target?.classList.remove('drop-before', 'drop-after');
    target = null;
  }
  handle.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    pointer = event.pointerId;
    handle.setPointerCapture(pointer);
    row.classList.add('dragging-task');
  });
  handle.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    clearTarget();
    const scroller = taskScroll.getBoundingClientRect();
    if (event.clientY > scroller.bottom - 36) taskScroll.scrollTop += 14;
    if (event.clientY < scroller.top + 36) taskScroll.scrollTop -= 14;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest('.task-wrap');
    if (!under || under === row) return;
    target = under;
    const bounds = target.getBoundingClientRect();
    after = event.clientY > bounds.top + bounds.height / 2;
    target.classList.add(after ? 'drop-after' : 'drop-before');
  });
  function end(event) {
    if (event.pointerId !== pointer) return;
    pointer = null;
    const other = target?.dataset.taskId;
    clearTarget();
    row.classList.remove('dragging-task');
    if (other && event.type === 'pointerup') moveTaskInToday(id, other, after);
  }
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('lostpointercapture', end);
  handle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const down = event.key === 'ArrowDown';
    const neighbor = down ? row.nextElementSibling : row.previousElementSibling;
    if (neighbor) moveTaskInToday(id, neighbor.dataset.taskId, down);
  });
}

function taskView(task, today) {
  if (task.done) return 'finished';
  if (task.placement === 'upcoming' || task.placement === 'someday') return 'upcoming';
  if (task.scheduledFor) return task.scheduledFor <= today ? 'today' : 'upcoming';
  return task.pinnedToday || (task.due && task.due <= today) ? 'today' : 'upcoming';
}

function upcomingDate(task) {
  return task.placement === 'someday' ? '' : task.scheduledFor || task.due || '';
}

function currentScheduleDestination(task) {
  if (!task || taskView(task, localISO()) !== 'upcoming') return '';
  return task.placement === 'someday' ? 'someday' : upcomingDate(task);
}

function normalizeTaskLink(value) {
  if (!value) return '';
  try {
    const link = new URL(value);
    if ((link.protocol === 'https:' || link.protocol === 'http:') && !link.username && !link.password) return link.href;
    if (link.protocol === 'bear:' && link.hostname === 'x-callback-url' && link.pathname === '/open-note') {
      const noteLink = new URL('bear://x-callback-url/open-note');
      for (const key of ['id', 'title', 'header']) {
        const parameter = link.searchParams.get(key);
        if (parameter) noteLink.searchParams.set(key, parameter);
      }
      if (noteLink.searchParams.has('id') || noteLink.searchParams.has('title')) return noteLink.href;
    }
  } catch {}
  return '';
}

function nextOccurrence(task, today = localISO()) {
  const { freq, interval, mode, anchorDay } = task.recur;
  const afterCompletion = mode === 'after' || !task.due;
  const base = afterCompletion ? today : task.due;
  const date = new Date(base + 'T00:00:00');
  if (!Number.isFinite(date.getTime())) return null;
  const count = Math.max(1, Math.floor(Number(interval) || 1));
  const recurrence = { ...task.recur };
  if (freq === 'daily' || freq === 'weekly') {
    const step = count * (freq === 'weekly' ? 7 : 1);
    const elapsed = (Date.parse(today) - Date.parse(base)) / 86400000;
    date.setDate(date.getDate() + step * Math.max(1, Math.floor(elapsed / step) + 1));
  } else if (freq === 'monthly') {
    const day = afterCompletion ? date.getDate() : anchorDay || date.getDate();
    if (!afterCompletion) recurrence.anchorDay = day;
    const current = new Date(today + 'T00:00:00');
    const elapsed = (current.getFullYear() - date.getFullYear()) * 12 + current.getMonth() - date.getMonth();
    const month = date.getMonth();
    function setMonth(offset) {
      date.setDate(1);
      date.setMonth(offset);
      const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
      date.setDate(Math.min(day, last));
    }
    const steps = Math.max(1, Math.floor(elapsed / count));
    setMonth(month + count * steps);
    if (Number.isFinite(date.getTime()) && localISO(date) <= today) setMonth(date.getMonth() + count);
  } else {
    return null;
  }
  return Number.isFinite(date.getTime()) ? { due: localISO(date), recur: recurrence } : null;
}

function collapseTaskRow(wrap) {
  if (reducedMotion.matches) return false;
  const height = wrap.getBoundingClientRect().height + 'px';
  const { borderBottomWidth } = getComputedStyle(wrap);
  wrap.classList.add('leaving');
  const collapse = wrap.animate(
    [{ height, borderBottomWidth }, { height: '0px', borderBottomWidth: '0px' }],
    { duration: 200, delay: 28, easing: 'cubic-bezier(.22,.72,.26,1)', fill: 'both' },
  );
  collapse.onfinish = () => {
    if (!wrap.isConnected) return;
    if (wrap.contains(document.activeElement)) {
      const siblings = [...wrap.parentElement.children];
      const index = siblings.indexOf(wrap);
      const next = [...siblings.slice(index + 1), ...siblings.slice(0, index).reverse()]
        .find(item => !item.classList.contains('leaving'));
      focusRow(next, { preventScroll: true });
    }
    wrap.remove();
    if (!taskList.querySelector('.leaving')) render(true);
  };
  return true;
}

function persistTasks(message, undo, rowLeaving = false) {
  ghPush();
  saveLocal();
  if (!rowLeaving) render();
  if (message) showToast(message, undo);
}

function changeTask(id, action, value) {
  const index = state.tasks.findIndex(task => task.id === id);
  if (index === -1) return;
  const original = state.tasks[index];
  if (action === 'finish' && original.done) return;
  const task = { ...original };
  let next = null;
  if (action === 'delete') {
    state.tasks.splice(index, 1);
  } else {
    if (action === 'finish') {
      task.done = true;
      task.completedAt = new Date().toISOString();
      if (task.recur) {
        const occurrence = nextOccurrence(task, localISO(new Date(task.completedAt)));
        if (occurrence) {
          next = { ...original, ...occurrence, id: uid(), done: false, pinnedToday: false, pomodoros: 0 };
          delete next.placement;
          delete next.scheduledFor;
          delete next.completedAt;
          delete next.todayOrder;
          delete task.recur;
        }
      }
    } else if (action === 'category') {
      task.categories = value ? [value] : [];
    } else if (action === 'restore') {
      task.done = false;
      delete task.completedAt;
    } else {
      task.pinnedToday = action === 'today';
      if (task.done && (task.pinnedToday || action === 'schedule' || action === 'someday' || action === 'upcoming')) {
        task.done = false;
        delete task.completedAt;
      }
      if (action === 'upcoming' || action === 'someday') task.placement = action;
      else delete task.placement;
      if (action === 'schedule') task.scheduledFor = value;
      else delete task.scheduledFor;
    }
    state.tasks[index] = task;
    if (next) state.tasks.unshift(next);
  }

  const message = {
    delete: 'Task deleted', finish: next ? 'Finished · next occurrence added' : 'Task finished',
    restore: 'Task restored', today: 'Moved to Today', upcoming: 'Moved to Upcoming',
    someday: 'Moved to Someday', category: value ? 'Category set to ' + categoryLabels[value] : 'Category cleared',
  }[action] || 'Scheduled for ' + dateLabel(value, localISO(), calendarDate(1));
  return { message, undo: () => {
    const currentIndex = state.tasks.findIndex(item => item.id === id);
    if (action === 'delete' && currentIndex === -1) state.tasks.splice(index, 0, original);
    const current = state.tasks[currentIndex];
    if (current && action !== 'delete') {
      const restored = { ...current };
      for (const key of ['done', 'completedAt', 'pinnedToday', 'placement', 'scheduledFor', 'recur', 'categories']) {
        if (JSON.stringify(task[key]) === JSON.stringify(original[key])
          || JSON.stringify(current[key]) !== JSON.stringify(task[key])) continue;
        if (Object.hasOwn(original, key)) restored[key] = original[key];
        else delete restored[key];
      }
      state.tasks[currentIndex] = restored;
    }
    if (next) state.tasks = state.tasks.filter(item => item.id !== next.id
      || Object.keys(item).some(key => JSON.stringify(item[key]) !== JSON.stringify(next[key])));
  } };
}

function performTaskAction(id, action, rowLeaving, value) {
  performTaskActions([id], action, value, rowLeaving);
}

function performTaskActions(ids, action, value, rowLeaving) {
  const changes = ids.map(id => changeTask(id, action, value)).filter(Boolean);
  if (!changes.length) return false;
  const message = changes.length === 1 ? changes[0].message : {
    delete: 'Tasks deleted', finish: 'Tasks finished', restore: 'Tasks restored', today: 'Moved to Today',
    upcoming: 'Moved to Upcoming', someday: 'Moved to Someday', category: 'Categories updated',
  }[action] || changes[0].message;
  persistTasks(changes.length === 1 ? message : `${message} · ${changes.length} tasks`, () => {
    for (const change of changes.reverse()) change.undo();
    persistTasks('Undone');
  }, rowLeaving);
  return true;
}

function taskCategory(task) {
  const keys = task?.categories || [];
  const groups = new Set();
  for (const key of keys) {
    if (Object.hasOwn(categoryLabels, key)) groups.add(key);
    else if (Object.hasOwn(legacyCategoryGroups, key)) groups.add(legacyCategoryGroups[key]);
    else if (typeof CAT_LABEL[key] === 'string') {
      const label = CAT_LABEL[key].trim().toLowerCase();
      if (Object.hasOwn(categoryLabels, label)) groups.add(label);
    }
  }
  return groups.size === 1 ? [...groups][0] : '';
}

function categoryButton(key, label, className) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className + ' category-choice';
  button.dataset.key = key;
  button.dataset.category = key;
  button.textContent = label;
  return button;
}

function makeTaskRow(task, today, tomorrow, view = currentView, onDesktop = false) {
  const wrap = document.createElement('div');
  wrap.className = 'task-wrap';
  wrap.dataset.taskId = task.id;
  renderedTasks.set(wrap, task);
  const row = document.createElement('div');
  row.className = `task${task.priority === 'hi' ? ' hi' : ''}${task.done ? ' done' : ''}`;

  const category = taskCategory(task);
  const categoryBadge = category
    ? `<span class="cat" data-category="${category}">${categoryLabels[category]}</span>` : '';
  const dueStatus = task.due < today ? 'overdue' : task.due === today ? 'today' : '';
  const due = task.due ? `<span class="due ${dueStatus}">Due ${esc(dateLabel(task.due, today, tomorrow))}</span>` : '';
  const scheduled = view === 'upcoming' && task.scheduledFor
    ? `<span class="scheduled-label">Scheduled ${esc(dateLabel(task.scheduledFor, today, tomorrow))}</span>` : '';
  const repeat = task.recur ? '<span class="task-repeat" aria-label="Repeating task" title="Repeating task">↻</span>' : '';
  const title = task.title || task.text || 'Untitled task';
  const moveAction = view === 'today' ? 'upcoming' : 'today';

  row.innerHTML = `
    <button type="button" class="task-cb" aria-label="${task.done ? 'Restore task' : 'Finish task'}"></button>
    <div class="task-body">
      <div class="task-title"><button type="button" class="task-title-button">${esc(title)}</button></div>
      <div class="task-meta${scheduled ? ' has-scheduled-date' : ''}">${due}${scheduled}${repeat}${categoryBadge}</div>
    </div>
    ${onDesktop ? '' : `<button class="task-move" type="button">Move to ${viewNames[moveAction]} <span class="desktop-only" aria-hidden="true">→</span></button>`}
    ${editingOrder && !onDesktop ? '<button class="task-reorder" type="button" title="Drag or use arrow keys"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8h12M6 12h12M6 16h12"/></svg></button>' : ''}`;

  const url = normalizeTaskLink(task.link);
  if (url) {
    const link = document.createElement('a');
    link.className = 'task-link';
    link.href = url;
    link.setAttribute('aria-label', 'Open link for ' + title);
    link.title = 'Open task link';
    if (!url.startsWith('bear:')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    link.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 5h6v6m0-6-8 8m6 0v5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h5"/></svg>';
    row.insertBefore(link, row.querySelector('.task-move'));
  }

  if (onDesktop) {
    wrap.append(row);
    return wrap;
  }

  row.querySelector('.task-cb').addEventListener('click', event => {
    if (wrap.classList.contains('leaving')) return;
    let rowLeaving = false;
    if (!task.done && event.detail > 0) {
      row.classList.add('done');
      rowLeaving = collapseTaskRow(wrap);
    }
    performTaskAction(task.id, task.done ? 'restore' : 'finish', rowLeaving);
  });
  row.querySelector('.task-move').addEventListener('click', () => performTaskAction(task.id, moveAction));
  row.addEventListener('click', event => {
    if (!event.target.closest('.task-cb, .task-move, .task-reorder, .task-link')) openTaskEditor(task, event.detail === 0);
  });

  if (editingOrder) {
    const handle = row.querySelector('.task-reorder');
    handle.setAttribute('aria-label', 'Reorder ' + title);
    attachReorder(wrap, handle);
  } else if (currentView === 'today') {
    attachSwipe(wrap, row, task.id, { action: 'finish', label: 'Finish' }, { action: 'schedule', label: 'Schedule' });
  } else if (currentView === 'upcoming') {
    attachSwipe(wrap, row, task.id, { action: 'today', label: 'Today' }, { action: 'schedule', label: 'Schedule' });
  } else {
    attachSwipe(wrap, row, task.id, null, { action: 'today', label: 'Today' });
  }
  wrap.append(row);
  return wrap;
}

function closeRowGesture(restoreFocus = false) {
  if (rowGestureMenu.hidden) return;
  if (restoreFocus && gestureRow?.isConnected) gestureRow.querySelector('.task-title-button').focus({ preventScroll: true });
  rowGestureMenu.hidden = true;
  rowGestureShade.hidden = true;
  rowGestureMenu.replaceChildren();
  gestureRow = null;
}

function openRowGesture(row, actions, x, y, kind) {
  const directional = kind === 'hold';
  gestureRow = row;
  rowGestureMenu.dataset.kind = kind;
  rowGestureMenu.setAttribute('aria-label', directional ? 'Task actions' : 'Reschedule options');
  rowGestureMenu.replaceChildren(...actions.map(({ label, icon, destination, danger, run }) => {
    const button = document.createElement('button');
    button.type = 'button';
    if (danger) button.classList.add('gesture-danger');
    if (destination !== undefined) button.dataset.destination = destination;
    if (kind === 'schedule') button.innerHTML = destinationIcon(label);
    if (icon) {
      const glyph = document.createElement('span');
      glyph.className = 'row-gesture-icon';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.innerHTML = icon;
      button.append(glyph);
    }
    const caption = document.createElement('span');
    caption.textContent = label;
    button.append(caption);
    button.addEventListener('click', () => {
      closeRowGesture(directional);
      run();
    });
    return button;
  }));
  let hub;
  if (directional) {
    hub = document.createElement('span');
    hub.className = 'row-gesture-hub';
    hub.setAttribute('aria-hidden', 'true');
    rowGestureMenu.append(hub);
  }
  rowGestureMenu.hidden = false;
  rowGestureShade.hidden = !directional;
  const { width, height } = rowGestureMenu.getBoundingClientRect();
  const viewportHeight = document.documentElement.clientHeight;
  const viewportWidth = document.documentElement.clientWidth;
  const left = Math.max(8, Math.min(viewportWidth - width - 8, x - width / 2));
  const rowBounds = directional ? row.getBoundingClientRect() : row.parentElement.getBoundingClientRect();
  const hubBounds = hub?.getBoundingClientRect();
  const anchor = hubBounds
    ? hubBounds.top - rowGestureMenu.getBoundingClientRect().top + hubBounds.height / 2
    : 0;
  const bottomControls = composer.hidden ? nav : composer;
  const usableBottom = Math.min(viewportHeight - 8, bottomControls.getBoundingClientRect().top - 6);
  const below = rowBounds.bottom + 8;
  const above = rowBounds.top - height - 8;
  const scheduleTop = below + height <= usableBottom || above < 8 ? below : above;
  const fitTop = directional ? y - anchor : scheduleTop;
  rowGestureMenu.style.left = left + 'px';
  rowGestureMenu.style.top = Math.max(8, Math.min(viewportHeight - height - 8, fitTop)) + 'px';
}

function withinGestureTarget(button, x, y, margin = 0) {
  const bounds = button.getBoundingClientRect();
  return x >= bounds.left - margin && x <= bounds.right + margin
    && y >= bounds.top - margin && y <= bounds.bottom + margin;
}

function rowGestureTarget(x, y) {
  if (rowGestureMenu.hidden) return null;
  const previous = rowGestureMenu.querySelector('.gesture-target:not(.gesture-danger)');
  if (previous && withinGestureTarget(previous, x, y, 6)) return previous;
  return [...rowGestureMenu.querySelectorAll('button')].find(button => withinGestureTarget(button, x, y));
}

function highlightRowGesture(x, y) {
  const target = rowGestureTarget(x, y);
  for (const button of rowGestureMenu.querySelectorAll('button')) button.classList.toggle('gesture-target', button === target);
}

function taskHoldActions(id) {
  const task = state.tasks.find(item => item.id === id);
  if (!task) return [];
  const actions = [
    { label: 'Edit', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16 11-11 4 4L8 20H4Zm9-9 4 4"/></svg>', run: () => openTaskEditor(task) },
    { label: 'Category', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h8l9 9-7 7-10-10V4Zm4 4h.01"/></svg>', run: () => openCategorySheet(id) },
  ];
  if (!task.done) actions.push({
    label: 'Schedule', icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="6" width="16" height="14" rx="2"/><path d="M4 10h16M8 4v4m8-4v4"/></svg>',
    run: () => openScheduleSheet(id),
  });
  actions.push({
    label: 'Delete', danger: true,
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 3v7m4-7v7"/></svg>',
    run: () => performTaskAction(id, 'delete'),
  });
  return actions;
}

rowGestureShade.addEventListener('click', () => closeRowGesture(true));
document.addEventListener('pointerdown', event => {
  if (!rowGestureMenu.hidden && !rowGestureMenu.contains(event.target) && event.target !== rowGestureShade) {
    closeRowGesture();
  }
}, true);
taskScroll.addEventListener('scroll', () => closeRowGesture(), { passive: true });
window.addEventListener('resize', () => closeRowGesture(), { passive: true });
// Once a gesture owns the pointer, let it move vertically without starting list scroll.
taskList.addEventListener('touchmove', event => {
  if (!rowGestureMenu.hidden && event.cancelable && event.touches.length === 1) event.preventDefault();
}, { passive: false });

const swipeArrivals = new Set();
let swipePreviewOwner;
let swipePreviewTab;
const tabPulses = new WeakMap();

function previewSwipeTab(owner, view) {
  if (!view && swipePreviewOwner !== owner) return;
  const tab = view && view !== currentView ? nav.querySelector(`[data-view="${view}"]`) : null;
  if (tab !== swipePreviewTab) {
    swipePreviewTab?.classList.remove('swipe-preview');
    tab?.classList.add('swipe-preview');
    swipePreviewTab = tab;
  }
  swipePreviewOwner = tab ? owner : null;
}

function pulseSwipeTab(view) {
  if (!mobileLayout.matches || view === currentView) return;
  const tab = nav.querySelector(`[data-view="${view}"]`);
  tabPulses.get(tab)?.cancel();
  tab.classList.add('swipe-arrival');
  const pulse = tab.animate([{ backgroundColor: 'var(--swipe-tab-fill)' }, { backgroundColor: 'transparent' }],
    { duration: reducedMotion.matches ? 0 : 300, easing: 'ease-out' });
  tabPulses.set(tab, pulse);
  pulse.onfinish = () => tab.classList.remove('swipe-arrival');
}

function attachSwipe(wrap, row, id, left, right) {
  row.classList.add('swipeable');
  const hints = [left, right].map((target, index) => {
    if (!target) return null;
    const hint = document.createElement('div');
    hint.className = `swipe-hint ${index === 0 ? 'left' : 'right'}${target.action === 'finish' ? ' complete' : ''}`;
    hint.dataset.destination = target.action === 'finish' ? 'complete' : '0';
    hint.setAttribute('aria-hidden', 'true');
    const icon = target.action === 'finish' ? finishIcon : destinationIcon(target.label);
    hint.innerHTML = '<span class="swipe-glyph">' + icon + '</span><span>' + target.label + '</span>';
    wrap.append(hint);
    return hint;
  });

  let pointer = null;
  let startX = 0;
  let startY = 0;
  let distance = 0;
  let swipeStartedAt = 0;
  let lastSwipeMoveAt = 0;
  let swipeVelocity = 0;
  let lastSwipeY = 0;
  let swiping = false;
  let blockedClick = false;
  let committed = false;
  let holdTimer;
  let holding = false;
  let steering = false;
  let rebound;
  let grabbedRebound = false;
  let originOffset = 0;
  const threshold = 76;
  const hasSchedule = right?.action === 'schedule';
  const scheduleLabel = hasSchedule ? hints[1].lastElementChild : null;
  let currentDestination;
  let tomorrowThreshold;

  function resetSwipe() {
    row.style.transform = '';
    wrap.classList.remove('swipe-lifted');
    wrap.style.removeProperty('--swipe-lift');
  }

  function settleSwipe() {
    previewSwipeTab(row);
    hints.forEach(hint => { if (hint) hint.style.opacity = 0; });
    if (!row.style.transform || reducedMotion.matches) {
      resetSwipe();
      return;
    }
    const from = getComputedStyle(row).transform;
    rebound?.cancel();
    const x = from === 'none' ? 0 : new DOMMatrixReadOnly(from).m41;
    const overshoot = Math.min(4, Math.abs(x) * .075) * -Math.sign(x);
    const animation = row.animate([
      { transform: from, easing: 'cubic-bezier(.2,.82,.28,1)' },
      { offset: .74, transform: `translateX(${overshoot}px)`, easing: 'ease-out' },
      { transform: 'translateX(0)' },
    ], { duration: 200, fill: 'both' });
    rebound = animation;
    animation.onfinish = () => {
      if (rebound !== animation) return;
      resetSwipe();
      animation.cancel();
      rebound = null;
    };
  }

  function swipeDestination(action) {
    return action === 'finish' ? 'finished' : action === 'today' ? 'today' : 'upcoming';
  }

  function commitSwipe(action, date) {
    rebound?.cancel();
    rebound = null;
    committed = true;
    previewSwipeTab(row);
    const destination = swipeDestination(action);
    pulseSwipeTab(destination);
    if (destination === currentView && !reducedMotion.matches) swipeArrivals.add(id);
    row.classList.add('moving');
    row.style.transform = `translateX(${distance < 0 ? -110 : 110}%) scale(.97)`;
    performTaskAction(id, action, collapseTaskRow(wrap), date);
  }

  function openSwipeDatePicker() {
    settleSwipe();
    openScheduleSheet(id);
  }

  row.addEventListener('pointerdown', event => {
    if (event.pointerType === 'mouse' || !event.isPrimary || committed || event.target.closest('.task-move, .task-link')) return;
    const checkbox = event.target.closest('.task-cb');
    if (checkbox) {
      const { left, right, top, bottom } = checkbox.getBoundingClientRect();
      // Touch target expansion can route a swipe from beside the checkbox to its button.
      if (event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) return;
    }
    closeRowGesture();
    pointer = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    distance = 0;
    swipeStartedAt = lastSwipeMoveAt = event.timeStamp;
    swipeVelocity = 0;
    lastSwipeY = event.clientY;
    if (hasSchedule) {
      currentDestination = currentScheduleDestination(state.tasks.find(task => task.id === id));
      tomorrowThreshold = currentDestination === calendarDate(1) ? Infinity
        : Math.max(112, Math.min(wrap.clientWidth * .40, 150));
    }
    swiping = false;
    blockedClick = false;
    row.classList.remove('moving');
    grabbedRebound = Boolean(rebound);
    originOffset = 0;
    if (rebound) {
      const from = getComputedStyle(row).transform;
      originOffset = from === 'none' ? 0 : new DOMMatrixReadOnly(from).m41;
      row.style.transform = from;
      rebound.cancel();
      rebound = null;
    }
    holding = false;
    steering = false;
    if (event.pointerType === 'touch' && !grabbedRebound) {
      holdTimer = setTimeout(() => {
        if (!row.isConnected || pointer === null) return;
        holding = true;
        blockedClick = true;
        row.setPointerCapture(pointer);
        openRowGesture(row, taskHoldActions(id), startX, startY, 'hold');
      }, 420);
    }
  });

  row.addEventListener('contextmenu', event => {
    if (!event.target.closest('.task-link') && (event.pointerType === 'touch' || holding)) event.preventDefault();
  });
  row.addEventListener('keydown', event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    event.preventDefault();
    const { left, width, top, height } = row.getBoundingClientRect();
    openRowGesture(row, taskHoldActions(id), left + width / 2, top + height / 2, 'hold');
    rowGestureMenu.firstElementChild?.focus();
  });

  row.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const verticalStep = event.clientY - lastSwipeY;
    lastSwipeY = event.clientY;
    if (!holding && gestureRow === row && !steering && Math.abs(dy) > 14) {
      const tray = rowGestureMenu.getBoundingClientRect();
      const towardTray = tray.bottom <= startY ? dy < 0 : dy > 0;
      const insideTray = event.clientY >= tray.top && event.clientY <= tray.bottom;
      steering = towardTray && (insideTray || Math.abs(verticalStep) > Math.abs(dx - distance));
    }
    if (holding || steering) {
      if (!holding || Math.hypot(dx, dy) > 12) highlightRowGesture(event.clientX, event.clientY);
      else highlightRowGesture(-1, -1);
      return;
    }
    if (Math.hypot(dx, dy) > 8) clearTimeout(holdTimer);
    if (!swiping) {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) {
        pointer = null;
        if (grabbedRebound) settleSwipe();
        return;
      }
      if (Math.abs(dx) < 9) return;
      swiping = true;
      blockedClick = true;
      row.setPointerCapture(event.pointerId);
    }
    const nextDistance = (dx < 0 ? left : right) ? dx : 0;
    if (nextDistance !== distance) {
      swipeVelocity = (nextDistance - distance) / Math.max(1, event.timeStamp - lastSwipeMoveAt);
      lastSwipeMoveAt = event.timeStamp;
    }
    distance = nextDistance;
    const scheduling = distance > 0 && hasSchedule;
    const tomorrow = scheduling && distance >= tomorrowThreshold;
    if (scheduling && distance >= threshold && !tomorrow && gestureRow !== row) {
      const options = [
        { label: 'Tomorrow', destination: 1, date: calendarDate(1), run: () => commitSwipe('schedule', calendarDate(1)) },
        { label: 'Someday', destination: 2, date: 'someday', run: () => commitSwipe('someday') },
        { label: 'Pick a date', destination: 0, run: openSwipeDatePicker },
      ];
      openRowGesture(row, options.filter(option => option.date !== currentDestination),
        document.documentElement.clientWidth / 2, 0, 'schedule');
    }
    if (gestureRow === row) {
      if (!scheduling || distance < threshold || tomorrow) closeRowGesture();
      else highlightRowGesture(event.clientX, event.clientY);
    }
    if (scheduleLabel && hints[1].dataset.destination !== (tomorrow ? '1' : '0')) {
      scheduleLabel.textContent = tomorrow ? 'Tomorrow' : 'Schedule';
      hints[1].firstElementChild.innerHTML = destinationIcon(scheduleLabel.textContent);
      hints[1].dataset.destination = tomorrow ? 1 : 0;
    }
    const span = scheduling ? 118 : 82;
    const travel = Math.abs(distance);
    const resisted = travel <= threshold ? travel - 12 * (travel / threshold) ** 2
      : threshold - 12 + span * (1 - Math.exp(-.68 * (travel - threshold) / span));
    const carry = originOffset * Math.max(0, 1 - Math.abs(dx) / 42);
    const visibleDistance = carry + Math.sign(distance) * resisted;
    const lift = reducedMotion.matches ? 0 : Math.max(0, Math.min(1, (Math.abs(visibleDistance) - 43) / 26));
    wrap.classList.toggle('swipe-lifted', lift > 0);
    wrap.style.setProperty('--swipe-lift', lift);
    row.style.transform = `translate(${visibleDistance}px, ${-2 * lift}px) scale(${1 - .028 * lift})`;
    const target = distance < 0 ? left : right;
    previewSwipeTab(row, target && travel >= threshold ? swipeDestination(target.action) : null);
    hints.forEach((hint, index) => {
      if (hint) {
        const visible = index === 0 ? distance < 0 : distance > 0;
        hint.style.opacity = visible ? Math.min(1, Math.abs(distance) / 44) : 0;
        hint.classList.toggle('ready', visible && Math.abs(distance) >= threshold);
      }
    });
  });

  function release(event) {
    if (event.pointerId !== pointer) return;
    pointer = null;
    clearTimeout(holdTimer);
    const picked = (holding || steering) && gestureRow === row && event.type === 'pointerup'
      && rowGestureTarget(event.clientX, event.clientY);
    if (holding) {
      holding = false;
      highlightRowGesture(-1, -1);
      if (picked && Math.hypot(event.clientX - startX, event.clientY - startY) > 12) picked.click();
      else if (event.type !== 'pointerup') closeRowGesture();
      else rowGestureMenu.firstElementChild?.focus({ preventScroll: true });
      return;
    }
    if (!swiping) {
      if (grabbedRebound) settleSwipe();
      return;
    }
    if (picked) {
      picked.click();
      return;
    }
    if (gestureRow === row && event.type !== 'pointerup') closeRowGesture();
    // A recent rightward flick can commit before the full travel threshold.
    const flickedRight = distance >= 50 && event.timeStamp - lastSwipeMoveAt < 100
      && swipeVelocity > 0 && Math.max(swipeVelocity, distance / Math.max(1, event.timeStamp - swipeStartedAt)) >= .6;
    const tomorrow = hasSchedule && Number.isFinite(tomorrowThreshold) && (distance >= tomorrowThreshold || flickedRight);
    const target = distance < 0 && -distance >= threshold ? left
      : distance > 0 && (hasSchedule ? tomorrow : distance >= threshold) ? right : null;
    if (target && !steering && event.type === 'pointerup') {
      if (gestureRow === row) closeRowGesture();
      commitSwipe(target.action, target.action === 'schedule' ? calendarDate(1) : undefined);
    } else {
      settleSwipe();
    }
  }

  row.addEventListener('pointerup', release);
  row.addEventListener('pointercancel', release);
  row.addEventListener('lostpointercapture', event => {
    if (event.target === row) release(event);
  });
  row.addEventListener('click', event => {
    if (blockedClick && event.detail > 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      blockedClick = false;
    }
  }, true);
}

function updateFilters() {
  const names = [...hiddenCategories].map(key => categoryLabels[key]).filter(Boolean);
  byId('filterSummary').hidden = currentView !== 'today' || !names.length;
  byId('filterLabel').textContent = names.length === 1 ? `${names[0]} hidden` : `${names.length} categories hidden`;
  for (const button of filterRow.children) {
    const hidden = hiddenCategories.has(button.dataset.key);
    button.classList.toggle('active', hidden);
    button.setAttribute('aria-pressed', hidden);
  }
}

function saveFilters() {
  try { localStorage.setItem('kw_hidden_categories_v1', JSON.stringify([...hiddenCategories])); } catch {}
  render();
}

function buildCategoryFilters() {
  filterRow.replaceChildren(...Object.entries(categoryLabels).map(([key, label]) => {
    const button = categoryButton(key, label, 'chip');
    button.addEventListener('click', () => {
      if (hiddenCategories.has(key)) hiddenCategories.delete(key);
      else hiddenCategories.add(key);
      saveFilters();
    });
    return button;
  }));
  updateFilters();
}

function taskRows() {
  return [...taskList.querySelectorAll('.task-wrap:not(.leaving)')];
}

function focusRow(row, options) {
  if (row) row.querySelector(editingOrder ? '.task-reorder' : '.task-title-button')?.focus(options);
  else focusViewTitle();
}

function focusViewTitle() {
  if (!mobileLayout.matches || document.documentElement.hasAttribute('data-keyboard-focus')) {
    byId('viewTitle').focus({ preventScroll: true });
  }
}

function replaceTaskList(...nodes) {
  const active = document.activeElement;
  const oldRow = active.closest('.task-wrap');
  const index = oldRow ? [...taskList.querySelectorAll('.task-wrap')].indexOf(oldRow) : -1;
  const scrollTop = taskScroll.scrollTop;
  taskList.replaceChildren(...nodes);
  taskScroll.scrollTop = scrollTop;
  if (!oldRow) return;
  const rows = taskRows();
  const row = rows.find(item => item.dataset.taskId === oldRow.dataset.taskId)
    || rows[Math.max(0, Math.min(index, rows.length - 1))];
  const control = ['task-title-button', 'task-cb', 'task-move', 'task-reorder', 'task-link'].find(cls => active.classList.contains(cls));
  const replacement = control && row?.querySelector('.' + control);
  if (replacement?.getClientRects().length) replacement.focus({ preventScroll: true });
  else focusRow(row);
}

function render(afterDeparture = false) {
  afterDeparture = afterDeparture === true;
  if (!afterDeparture) {
    closeRowGesture();
    previewSwipeTab(swipePreviewOwner);
  }
  const today = localISO();
  const tomorrow = calendarDate(1);
  const query = search.value.trim().toLowerCase();
  if (desktopWorkspace.matches && desktop) {
    desktop.render(today, tomorrow, query);
    return;
  }
  const currentTasks = currentView === 'today' ? todayTasks(today)
    : state.tasks.filter(task => taskView(task, today) === currentView);
  const tasks = currentTasks
    .filter(task => currentView !== 'today' || !hiddenCategories.has(taskCategory(task)))
    .filter(task => !query || [task.title || task.text, task.note, task.link, categoryLabels[taskCategory(task)], ...(task.categories || []).map(key => CAT_LABEL[key])]
      .join(' ').toLowerCase().includes(query));
  if (currentView === 'finished') {
    tasks.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
  } else if (currentView === 'upcoming') {
    tasks.sort((a, b) => (upcomingDate(a) || '9999').localeCompare(upcomingDate(b) || '9999'));
  }

  const reorder = byId('reorderBtn');
  reorder.hidden = currentView !== 'today';
  reorder.disabled = tasks.length < 2 && !editingOrder;
  mobileReorder.hidden = reorder.hidden;
  mobileReorder.disabled = reorder.disabled;
  updateFilters();
  const wasCompleted = displayedCompletion;
  displayedCompletion = false;
  if (!tasks.length) {
    closeRowGesture();
    swipeArrivals.clear();
    const empty = document.createElement('div');
    empty.className = 'task-empty';
    empty.textContent = query ? 'No matching tasks.' : {
      today: hiddenCategories.size ? 'No visible tasks for today.' : 'Nothing on your list today.',
      upcoming: 'Nothing set aside yet.', finished: 'Finished tasks will show up here.',
    }[currentView];
    if (!query && currentView === 'today') {
      const count = currentTasks.length === 0 ? state.tasks.filter(task =>
        task.done && task.completedAt && localISO(new Date(task.completedAt)) === today).length : 0;
      if (count) {
        displayedCompletion = true;
        empty.classList.add('today-complete');
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const title = document.createElement('strong');
        title.textContent = 'Done for today';
        status.append(title, document.createTextNode(' · ' + count + ' finished'));
        empty.replaceChildren(status);
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'text-button';
      button.textContent = 'Add a task';
      button.addEventListener('click', () => quickAdd.focus());
      empty.append(document.createElement('br'), button);
    }
    replaceTaskList(empty);
    if ((afterDeparture || (displayedCompletion && !wasCompleted)) && !reducedMotion.matches) {
      empty.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }],
        { duration: 200, easing: 'ease-out' });
    }
    return;
  }

  if (afterDeparture) {
    const rows = taskRows();
    // Keep the live row nodes so a second swipe can continue through this render.
    if (rows.length === tasks.length && rows.every((row, index) => renderedTasks.get(row) === tasks[index])) return;
    closeRowGesture();
  }

  const week = calendarDate(7);
  const upcomingGroups = new Map(['Due or overdue', 'Tomorrow', 'This week', 'Later', 'Someday'].map(label => [label, []]));
  if (currentView === 'upcoming') {
    for (const task of tasks) {
      const date = upcomingDate(task);
      const label = !date ? 'Someday' : date <= today ? 'Due or overdue' : date === tomorrow ? 'Tomorrow'
        : date <= week ? 'This week' : 'Later';
      upcomingGroups.get(label).push(task);
    }
  }
  const groups = currentView === 'upcoming' ? [...upcomingGroups] : [['', tasks]];
  replaceTaskList(...groups.filter(([, items]) => items.length).map(([label, items]) => {
    const section = document.createElement('section');
    section.className = 'section';
    if (label) {
      const heading = document.createElement('h2');
      heading.textContent = label;
      section.append(heading);
    }
    const rows = document.createElement('div');
    rows.append(...items.map(task => makeTaskRow(task, today, tomorrow)));
    section.append(rows);
    return section;
  }));
  if (swipeArrivals.size && currentView === 'upcoming' && !reducedMotion.matches) {
    for (const row of taskRows()) {
      if (!swipeArrivals.has(row.dataset.taskId)) continue;
      row.querySelector('.task').animate([{ opacity: .45 }, { opacity: 1 }], { duration: 170, easing: 'ease-out' });
    }
  }
  swipeArrivals.clear();
}

function setReorderMode(active) {
  editingOrder = active;
  tasksView.classList.toggle('reordering', active);
  byId('reorderBtn').setAttribute('aria-pressed', active);
  quickActions.querySelector('[data-action="reorderBtn"]').setAttribute('aria-pressed', active);
}

function switchView(view, swipeOffset = 0) {
  const direction = Math.sign(viewOrder.indexOf(view) - viewOrder.indexOf(currentView));
  setQuickActions(false, false);
  setDestinationPicker(false);
  setReach(false);
  listTransition?.cancel();
  swipeArrivals.clear();
  if (document.activeElement.closest('.task-wrap')) focusViewTitle();
  currentView = view;
  if (view !== 'today') closeBatchPreview();
  setReorderMode(false);
  tasksView.dataset.view = view;
  byId('viewTitle').textContent = desktopWorkspace.matches ? 'Tasks' : viewNames[view];
  taskScroll.scrollTop = 0;
  lastTaskScrollTop = 0;
  nav.classList.remove('nav-scrolled-away');
  composer.hidden = view !== 'today';
  queueComposerViewport();
  byId('filterBtn').hidden = view !== 'today';
  filterRow.hidden = true;
  byId('filterBtn').setAttribute('aria-expanded', 'false');
  search.value = '';
  searchWrap.classList.remove('open');
  byId('searchBtn').setAttribute('aria-expanded', 'false');
  for (const button of nav.querySelectorAll('[data-view]')) {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  render();
  if (direction && !reducedMotion.matches) {
    const axis = !swipeOffset && matchMedia('(min-width: 768px)').matches ? 'Y' : 'X';
    listTransition = taskList.animate(
      [{ opacity: .55, transform: `translate${axis}(${direction * (swipeOffset || 9)}px)` }, { opacity: 1, transform: 'none' }],
      { duration: 175, easing: 'cubic-bezier(.2,.7,.3,1)' },
    );
  }
}

function openCategorySheet(id) {
  const task = state.tasks.find(item => item.id === id);
  if (!task) return;
  const selected = taskCategory(task);
  const options = [['', 'No category'], ...Object.entries(categoryLabels)];
  byId('taskCategoryOptions').replaceChildren(...options.map(([key, label]) => {
    const button = categoryButton(key, label, 's-chip');
    const active = key === selected;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
    button.addEventListener('click', () => {
      closeSheet();
      if (!active || desktopWorkspace.matches) {
        if (desktopWorkspace.matches) desktop.chooseCategory(id, key);
        else performTaskAction(id, 'category', 0, key);
      }
    });
    return button;
  }));
  openSheet('categorySheet', 'closeCategorySheet');
}

function openScheduleSheet(id, ids = [id]) {
  const task = state.tasks.find(item => item.id === id && (!item.done || desktopWorkspace.matches));
  if (!task) return;
  const form = byId('scheduleForm');
  form.dataset.taskId = id;
  byId('scheduleTaskName').textContent = task.title || task.text || 'Untitled task';
  byId('scheduleCalendar').open = false;
  scheduleCurrentDestination = ids.length === 1 ? currentScheduleDestination(task) : '';
  const shownDates = new Set([scheduleCurrentDestination]);
  const presets = schedulePresets();
  for (const button of schedulePresetButtons) {
    const offset = presets[button.dataset.schedule];
    const date = offset ? calendarDate(offset) : '';
    button.hidden = !date || shownDates.has(date);
    if (date) shownDates.add(date);
  }
  byId('scheduleSomeday').hidden = scheduleCurrentDestination === 'someday';
  const currentDate = upcomingDate(task);
  scheduleLimit = Math.max(3650, scheduleOffset(currentDate) || 1);
  scheduleAnchors = Object.values(presets);
  scheduleDrag = null;
  scheduleDigits = '';
  paintSchedule(scheduleOffset(currentDate) || 1);
  if (desktopWorkspace.matches && desktop.showSchedule(id, ids)) return;
  openSheet('scheduleSheet', 'closeScheduleSheet');
}

const scheduleRuler = byId('scheduleRuler');
const scheduleTrack = byId('scheduleTicks');
const scheduleInput = byId('scheduleDate');
const scheduleSave = byId('scheduleSave');
const schedulePresetButtons = byId('scheduleSheet').querySelectorAll('[data-schedule]');
const scheduleDayLength = 86_400_000;
const scheduleStep = 52;
const scheduleTicks = Array.from({ length: 11 }, () => document.createElement('span'));
const scheduleWeekday = new Intl.DateTimeFormat(undefined, { weekday: 'long' });
const scheduleShortDay = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
const scheduleFullDate = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
let scheduleSelected;
let scheduleCurrentDestination;
let scheduleLimit = 3650;
let scheduleDrag;
let scheduleDigits = '';
let scheduleDigitTime = 0;
let scheduleAnchors = [];
scheduleTrack.append(...scheduleTicks);

function scheduleOffset(date) {
  return Math.round((Date.parse(date) - Date.parse(localISO())) / scheduleDayLength);
}

function schedulePresets() {
  const now = new Date();
  const presets = { tomorrow: 1, monday: (8 - now.getDay()) % 7 || 7, week: 7 };
  if (desktopWorkspace.matches) {
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 2, 0).getDate();
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, Math.min(now.getDate(), monthEnd));
    presets.month = scheduleOffset(localISO(nextMonth));
  }
  return presets;
}

function paintSchedule(position) {
  position = Math.max(1, Math.min(scheduleLimit, position));
  const selected = Math.round(position);
  const offset = position - selected;
  const nearPreset = scheduleAnchors.includes(selected) && Math.abs(offset) < .24;
  // Compress a short stretch around each preset so the ticks linger there.
  scheduleTrack.style.transform = `translateX(${-(nearPreset ? offset * (.5 + Math.abs(offset) / .48) : offset) * scheduleStep}px)`;
  const iso = calendarDate(selected);
  scheduleSave.disabled = iso === scheduleCurrentDestination;
  if (scheduleSelected === selected && scheduleInput.value === iso) return;
  scheduleSelected = selected;
  const date = new Date(iso + 'T12:00:00');
  const formatted = scheduleFullDate.format(date);
  byId('scheduleWeekday').textContent = selected === 1 ? 'Tomorrow' : scheduleWeekday.format(date);
  byId('scheduleDay').textContent = `${formatted} · +${selected}d`;
  scheduleInput.min = calendarDate(1);
  scheduleInput.value = iso;
  scheduleRuler.setAttribute('aria-valuemax', scheduleLimit);
  scheduleRuler.setAttribute('aria-valuenow', selected);
  scheduleRuler.setAttribute('aria-valuetext', formatted);
  for (const [index, tick] of scheduleTicks.entries()) {
    const day = selected + index - 5;
    const valid = day >= 1 && day <= scheduleLimit;
    tick.classList.toggle('outside', !valid);
    tick.classList.toggle('selected', day === selected);
    tick.textContent = valid ? scheduleShortDay.format(new Date(calendarDate(day) + 'T12:00:00')) : '';
  }
}

scheduleRuler.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !event.isPrimary) return;
  scheduleDrag = { id: event.pointerId, startX: event.clientX, startY: event.clientY,
    lastX: event.clientX, time: event.timeStamp, origin: scheduleSelected, position: scheduleSelected, moved: false };
  scheduleRuler.setPointerCapture(event.pointerId);
});
scheduleRuler.addEventListener('pointermove', event => {
  if (scheduleDrag?.id !== event.pointerId) return;
  const drag = scheduleDrag;
  if (!drag.moved && Math.abs(event.clientX - drag.startX) < 5) return;
  drag.moved = true;
  const delta = drag.lastX - event.clientX;
  const speed = Math.abs(delta) / Math.max(8, event.timeStamp - drag.time);
  const precision = 1 + Math.abs(event.clientY - drag.startY) / 42;
  const gain = Math.min(3.2, 1 + Math.max(0, speed - .35) * 1.65) / precision;
  const home = Math.abs(event.clientX - drag.startX) <= 6;
  drag.position = home ? drag.origin : Math.max(1, Math.min(scheduleLimit, drag.position + delta * gain / 29));
  drag.lastX = event.clientX;
  drag.time = event.timeStamp;
  paintSchedule(drag.position);
});
scheduleRuler.addEventListener('pointerup', event => {
  if (scheduleDrag?.id !== event.pointerId) return;
  const { moved, origin, startX } = scheduleDrag;
  scheduleDrag = null;
  if (!moved) {
    const box = scheduleRuler.getBoundingClientRect();
    paintSchedule(origin + Math.round((event.clientX - box.left - box.width / 2) / scheduleStep));
  } else if (Math.abs(event.clientX - startX) <= 6) {
    paintSchedule(origin);
  } else {
    paintSchedule(scheduleSelected);
  }
  if (scheduleSelected !== origin && !scheduleRuler.closest('.workspace-inline')) saveSchedule(calendarDate(scheduleSelected));
});
scheduleRuler.addEventListener('wheel', event => {
  const delta = event.deltaY || event.deltaX;
  if (!scheduleRuler.closest('.workspace-inline') || !delta || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  paintSchedule(scheduleSelected + Math.sign(delta) * (event.shiftKey ? 7 : 1));
}, { passive: false });
for (const type of ['pointercancel', 'lostpointercapture']) {
  scheduleRuler.addEventListener(type, event => {
    if (scheduleDrag?.id !== event.pointerId) return;
    const { origin } = scheduleDrag;
    scheduleDrag = null;
    paintSchedule(origin);
  });
}
scheduleRuler.addEventListener('keydown', event => {
  if (scheduleRuler.closest('.workspace-inline') && /^\d$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    scheduleDigits = (event.timeStamp - scheduleDigitTime < 650 ? scheduleDigits : '') + event.key;
    scheduleDigitTime = event.timeStamp;
    paintSchedule(Number(scheduleDigits));
    return;
  }
  scheduleDigits = '';
  const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -7, PageUp: 7 }[event.key];
  if (!step && !['Home', 'End', 'Enter'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Enter') saveSchedule(calendarDate(scheduleSelected));
  else paintSchedule(event.key === 'Home' ? 1 : event.key === 'End' ? scheduleLimit : scheduleSelected + step);
});

function saveSchedule(date) {
  if (desktopWorkspace.matches && desktop.finishSchedule(date)) return;
  const id = byId('scheduleForm').dataset.taskId;
  const task = state.tasks.find(item => item.id === id && !item.done);
  if (task && currentScheduleDestination(task) === (date || 'someday')) return;
  closeSheet();
  if (task) {
    if (currentView === 'upcoming' && !reducedMotion.matches) swipeArrivals.add(id);
    const returning = morphSurface.dataset.morph === 'sheet' && controlMorph;
    if (returning) returning.finished.then(() => pulseSwipeTab('upcoming'), () => {});
    else pulseSwipeTab('upcoming');
    performTaskAction(id, date ? 'schedule' : 'someday', 0, date);
  }
}

function openSheet(id, focusId) {
  const sheet = byId(id);
  const dockSheet = mobileLayout.matches && sheet.classList.contains('dock-sheet');
  const morph = dockSheet && !reducedMotion.matches;
  const from = morph ? (morphSurface.dataset.morph === 'sheet' && !morphSurface.hidden
    ? quickSurfaceFrame(morphSurface) : dockSurfaceFrame()) : null;
  desktop?.closeSchedule(false);
  closeRowGesture();
  setQuickActions(false, false);
  setDestinationPicker(false);
  previousFocus = document.activeElement;
  openedSheet = sheet;
  if (dockSheet) nav.classList.remove('nav-scrolled-away');
  setSheetBackdrop(true, dockSheet, id === 'scheduleSheet');
  tasksView.inert = true;
  nav.inert = true;
  openedSheet.inert = false;
  openedSheet.classList.add('open');
  openedSheet.scrollTop = 0;
  if (morph) startControlMorph(from, quickSurfaceFrame(sheet), { sheet: true, reveal: sheet });
  byId(focusId).focus({ preventScroll: true });
}

function closeSheet() {
  if (!openedSheet) { desktop?.closeSchedule(); return; }
  const sheet = openedSheet;
  const dockSheet = mobileLayout.matches && sheet.classList.contains('dock-sheet');
  const morph = dockSheet && !reducedMotion.matches && !sheet.style.getPropertyValue('--sheet-keyboard-inset');
  const from = morph ? quickSurfaceFrame(morphSurface.dataset.morph === 'sheet' && !morphSurface.hidden ? morphSurface : sheet) : null;
  stopControlMorph();
  if (sheet.contains(document.activeElement)) document.activeElement.blur();
  sheet.classList.remove('open', 'dragging');
  sheet.style.transform = '';
  sheet.style.removeProperty('--sheet-keyboard-inset');
  sheet.style.removeProperty('--sheet-visible-height');
  sheet.inert = true;
  openedSheet = null;
  setSheetBackdrop(false, dockSheet);
  tasksView.inert = false;
  nav.inert = false;
  if (morph) startControlMorph(from, dockSurfaceFrame(), { sheet: true });
  if (previousFocus?.isConnected && previousFocus !== document.body && !previousFocus.matches('input, textarea, select')) {
    previousFocus.focus({ preventScroll: true });
  } else if (previousFocus?.closest('.task-wrap')) {
    focusRow(taskRows().find(row => row.dataset.taskId === previousFocus.closest('.task-wrap').dataset.taskId));
  }
  previousFocus = null;
  // Restore the layout viewport after iOS dismisses a keyboard inside a sheet.
  requestAnimationFrame(() => { if (!openedSheet) window.scrollTo(0, 0); });
}

function updateRepeatField() {
  const freq = byId('recurFrequency').value;
  byId('recurIntervalWrap').hidden = !freq;
  byId('recurModeWrap').hidden = !freq;
  byId('recurInterval').disabled = !freq;
  byId('recurMode').disabled = !freq;
  byId('recurUnitLabel').textContent = { daily: 'day(s)', weekly: 'week(s)', monthly: 'month(s)' }[freq] || '';
}

function openTaskEditor(task, focusTitle = false) {
  state.editingId = task?.id ?? null;
  byId('addSheetTitle').textContent = task ? 'Edit task' : 'New task';
  byId('saveTaskBtn').textContent = task ? 'Save Changes'
    : quickAddDestination ? 'Add to ' + quickAddDestinations[quickAddDestination] : 'Add Task';
  byId('deleteTaskBtn').hidden = !task;
  const mobileMove = byId('mobileMoveBtn');
  const view = task && desktopWorkspace.matches ? taskView(task, localISO()) : currentView;
  mobileMove.hidden = !task || desktopWorkspace.matches;
  mobileMove.textContent = view === 'today' ? 'Schedule…' : 'Move to Today';
  byId('rescheduleBtn').hidden = !task || (desktopWorkspace.matches ? false : view !== 'upcoming');
  titleInput.value = task ? task.title || task.text || '' : quickAdd.value;
  byId('taskDueInput').value = task?.due || '';
  byId('taskNoteInput').value = task?.note || '';
  linkInput.value = task?.link || '';
  linkInput.setCustomValidity('');
  byId('highPriority').checked = task?.priority === 'hi';
  byId('recurFrequency').value = task?.recur?.freq || '';
  byId('recurInterval').value = task?.recur?.interval || 1;
  byId('recurMode').value = task?.recur?.mode || 'schedule';
  byId('taskDetails').open = Boolean(task?.due || task?.note || task?.link || task?.recur);
  updateRepeatField();
  const categoryRow = byId('catRow');
  function selectCategory(selected) {
    for (const button of categoryRow.children) {
      const active = button.dataset.key === selected;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', active);
    }
  }
  categoryRow.replaceChildren(...Object.entries(categoryLabels).map(([key, label]) => {
    const button = categoryButton(key, label, 's-chip');
    button.addEventListener('click', () => selectCategory(button.classList.contains('active') ? '' : key));
    return button;
  }));
  selectCategory(taskCategory(task));
  initialTaskFields = readTaskFields();
  openSheet('addSheet', task && !focusTitle ? 'closeAddSheet' : 'taskTitleInput');
}

function readTaskFields() {
  const freq = byId('recurFrequency').value;
  return {
    title: titleInput.value.trim(),
    note: byId('taskNoteInput').value.trim(),
    link: linkInput.value.trim(),
    due: byId('taskDueInput').value,
    priority: byId('highPriority').checked ? 'hi' : 'md',
    categories: [...byId('catRow').querySelectorAll('.active')].map(chip => chip.dataset.key),
    recur: freq ? { freq, interval: Number(byId('recurInterval').value) || 1, mode: byId('recurMode').value } : null,
  };
}

function saveTask(event) {
  event.preventDefault();
  const fields = readTaskFields();
  if (!fields.title) return;
  const url = normalizeTaskLink(fields.link);
  if (fields.link && !url) {
    byId('taskDetails').open = true;
    linkInput.setCustomValidity('Enter a web link or a Bear note link.');
    linkInput.reportValidity();
    return;
  }
  const index = state.tasks.findIndex(task => task.id === state.editingId);
  const original = state.tasks[index];
  if (state.editingId !== null && !original) { closeSheet(); render(); return; }
  const destination = quickAddDestinations[quickAddDestination];
  const task = original ? { ...original } : { ...newQuickTask(fields.title), pomodoros: 0 };
  for (const [key, value] of Object.entries(fields)) {
    if (original && JSON.stringify(value) === JSON.stringify(initialTaskFields[key])) continue;
    if (key === 'recur') {
      if (!value) delete task.recur;
      else {
        const anchorDay = original?.recur?.anchorDay;
        task.recur = value.freq === 'monthly' && value.mode === 'schedule' && anchorDay
          ? { ...value, anchorDay } : value;
      }
    } else if (key === 'link') {
      if (url) task.link = url;
      else delete task.link;
    } else {
      task[key] = value;
    }
  }
  if (task.recur?.anchorDay && fields.due !== initialTaskFields.due) {
    task.recur = { ...task.recur };
    delete task.recur.anchorDay;
  }
  if (original) state.tasks[index] = task;
  else {
    state.tasks.unshift(task);
    clearQuickAdd();
  }
  closeSheet();
  persistTasks(original ? 'Task saved' : 'Added to ' + destination);
  if (!original) highlightNewTasks([task.id]);
}

function applyTheme(theme) {
  const name = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = name;
  byId('themeColor').content = name === 'dark' ? '#000000' : '#f2f2f7';
  try { localStorage.setItem(KEYS.theme, name); } catch {}
  document.querySelectorAll('.theme-swatch').forEach(button => {
    const active = button.dataset.theme === name;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active);
  });
}

function openSettings(focusId = 'closeSettingsSheet') {
  byId('ghGistId').value = state.settings.ghGistId || '';
  byId('ghToken').value = state.settings.ghToken || '';
  byId('ghStatusText').textContent = state.settings.ghToken && state.settings.ghGistId ? 'Sync configured' : 'Sync is off';
  openSheet('settingsSheet', focusId);
  if (focusId === 'gistSettingsLabel') byId(focusId).scrollIntoView({ block: 'nearest' });
}

for (const sheet of document.querySelectorAll('.sheet')) {
  let gesture = null;

  function resetSheetDrag() {
    gesture = null;
    if (!sheet.classList.contains('dragging')) return;
    sheet.classList.remove('dragging');
    sheet.style.transform = '';
  }

  sheet.addEventListener('touchstart', event => {
    resetSheetDrag();
    if (sheet !== openedSheet || sheet.scrollTop > 1 || event.touches.length !== 1
      || event.target.closest('button, input, textarea, select, label, summary, a, [contenteditable], #scheduleRuler')) return;
    const touch = event.touches[0];
    gesture = { id: touch.identifier, x: touch.clientX, y: touch.clientY, started: event.timeStamp, dragging: false };
  }, { passive: true });

  sheet.addEventListener('touchmove', event => {
    if (!gesture || sheet !== openedSheet) return;
    if (event.touches.length !== 1) { resetSheetDrag(); return; }
    const touch = event.touches[0];
    if (touch.identifier !== gesture.id) return;
    const down = touch.clientY - gesture.y;
    const across = Math.abs(touch.clientX - gesture.x);
    if (!gesture.dragging) {
      if (Math.max(Math.abs(down), across) < 7) return;
      if (down <= across || sheet.scrollTop > 1 || !event.cancelable) { resetSheetDrag(); return; }
      gesture.dragging = true;
      sheet.classList.add('dragging');
    }
    if (event.cancelable) event.preventDefault();
    if (!reducedMotion.matches) sheet.style.transform = `translateY(${Math.max(0, down)}px)`;
  }, { passive: false });

  sheet.addEventListener('touchend', event => {
    if (!gesture) return;
    const touch = [...event.changedTouches].find(item => item.identifier === gesture.id);
    if (!touch) return;
    const down = touch.clientY - gesture.y;
    const quickFlick = down >= 46 && event.timeStamp - gesture.started < 190;
    if (sheet === openedSheet && gesture.dragging && (down >= 78 || quickFlick)) {
      gesture = null;
      closeSheet();
    } else {
      resetSheetDrag();
    }
  }, { passive: true });

  sheet.addEventListener('touchcancel', resetSheetDrag, { passive: true });
}

function clearReachPreview() {
  tasksView.classList.remove('reach-dragging');
  tasksView.style.removeProperty('--reach-preview');
}

function setReach(active) {
  clearReachPreview();
  tasksView.classList.toggle('reach-active', active);
  byId('exitReach').hidden = !active;
}

function attachListGestures() {
  let gesture;
  const adjacentView = dx => viewOrder[viewOrder.indexOf(currentView) - Math.sign(dx)];

  tasksView.addEventListener('touchstart', event => {
    gesture = null;
    clearReachPreview();
    if (event.touches.length !== 1 || openedSheet || !quickActions.inert || editingOrder
      || !event.target.closest('#taskScroll, #reachSpace')
      || event.target.closest('.task-wrap, button:not(#exitReach), a, input, label, select, textarea')) return;
    const touch = event.touches[0];
    if (touch.clientX < 12 || touch.clientX > document.documentElement.clientWidth - 12) return;
    gesture = {
      x: touch.clientX, y: touch.clientY, start: event.timeStamp,
      canSwitch: taskScroll.contains(event.target),
      canReach: mobileLayout.matches && taskScroll.scrollTop <= 1,
      lowered: tasksView.classList.contains('reach-active'),
    };
  }, { passive: true });
  tasksView.addEventListener('touchmove', event => {
    if (!gesture) return;
    if (event.touches.length !== 1) { release(event); return; }
    const dx = event.touches[0].clientX - gesture.x;
    const dy = event.touches[0].clientY - gesture.y;
    if (!gesture.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return;
      if (!event.cancelable) { gesture = null; return; }
      if (gesture.canSwitch && Math.abs(dx) >= Math.abs(dy) * 1.25) {
        gesture.axis = 'x';
        listTransition?.cancel();
      } else if (gesture.canReach && (gesture.lowered ? -dy : dy) >= Math.abs(dx) * 1.25
        && taskScroll.scrollTop <= 1) {
        gesture.axis = 'y';
        gesture.height = Math.max(80, Math.min(170, tasksView.clientHeight * .21));
      } else { gesture = null; return; }
    }
    if (event.cancelable) event.preventDefault();
    if (reducedMotion.matches) return;
    if (gesture.axis === 'y') {
      const { lowered, height } = gesture;
      const offset = Math.max(0, Math.min(height, (lowered ? height : 0) + dy * .78));
      tasksView.classList.add('reach-dragging');
      tasksView.style.setProperty('--reach-preview', offset + 'px');
    } else {
      const next = adjacentView(dx);
      const offset = Math.sign(dx) * Math.min(next ? 64 : 18, Math.abs(dx) * (next ? .38 : .16));
      taskList.style.transform = `translateX(${offset}px)`;
    }
  }, { passive: false });

  function release(event) {
    if (!gesture) return;
    const { axis, x, y, start, lowered } = gesture;
    gesture = null;
    if (axis === 'y') {
      if (event.type === 'touchend') {
        const dy = event.changedTouches[0].clientY - y;
        if (lowered ? dy < -52 : dy > 52) setReach(!lowered);
      }
      clearReachPreview();
    } else if (axis === 'x') {
      const dx = event.type === 'touchend' ? event.changedTouches[0].clientX - x : 0;
      const next = adjacentView(dx);
      const threshold = event.timeStamp - start < 210 ? 42 : 72;
      const offset = taskList.style.transform;
      taskList.style.transform = '';
      if (dx && next && Math.abs(dx) >= threshold) switchView(next, 22);
      else if (offset) {
        listTransition = taskList.animate([{ transform: offset }, { transform: 'none' }],
          { duration: 150, easing: 'ease-out' });
      }
    }
  }
  tasksView.addEventListener('touchend', release, { passive: true });
  tasksView.addEventListener('touchcancel', release, { passive: true });
}
byId('exitReach').addEventListener('click', () => {
  setReach(false);
  focusViewTitle();
});

const actionItems = byId('quickActionItems');
const quickActionChildren = byId('quickActionChildren');
for (const [id, label] of [
  ['searchBtn', 'Search'], ['filterBtn', 'Filter'], ['reorderBtn', 'Reorder'],
  ['refreshBtn', 'Sync'], ['settingsBtn', 'Settings'],
]) {
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'quick-action';
  action.dataset.action = id;
  action.append(byId(id).querySelector('svg').cloneNode(true), document.createTextNode(label));
  if (id === 'filterBtn') action.setAttribute('aria-controls', 'filterRow');
  actionItems.append(action);
}
const mobileFilter = actionItems.querySelector('[data-action="filterBtn"]');
const mobileReorder = actionItems.querySelector('[data-action="reorderBtn"]');
mobileReorder.setAttribute('aria-description', 'Available with at least two visible Today tasks');
const mobileSettings = actionItems.querySelector('[data-action="settingsBtn"]');
const filterHome = filterRow.parentElement;

let controlMorph;
let controlReveal;
let backdropMotion;

function quickSurfaceFrame(element) {
  const { top, left, width, height } = element.getBoundingClientRect();
  const { borderRadius, borderTopWidth, borderColor, backgroundColor, boxShadow } = getComputedStyle(element);
  return {
    top: top + 'px', left: left + 'px', width: width + 'px', height: height + 'px',
    borderRadius, borderWidth: borderTopWidth, borderColor, backgroundColor, boxShadow,
  };
}

function stopControlMorph() {
  if (!controlMorph) return;
  controlMorph.cancel();
  controlReveal?.cancel();
  controlMorph = null;
  controlReveal = null;
  morphSurface.hidden = true;
  delete morphSurface.dataset.morph;
  document.body.classList.remove('quick-controls-morphing');
}

function dockSurfaceFrame() {
  const frame = quickSurfaceFrame(dock);
  const transform = getComputedStyle(nav).transform;
  if (transform !== 'none') frame.top = parseFloat(frame.top) - new DOMMatrixReadOnly(transform).m42 + 'px';
  return frame;
}

function setSheetBackdrop(open, dockSheet, schedule = false) {
  const overlay = byId('overlay');
  const opacity = overlay.hidden ? 0 : Number(getComputedStyle(overlay).opacity);
  backdropMotion?.cancel();
  backdropMotion = null;
  overlay.classList.toggle('open', open);
  if (open) {
    overlay.classList.toggle('dock-sheet-backdrop', dockSheet);
    overlay.classList.toggle('schedule-backdrop', schedule);
  }
  const hideBackdrop = () => {
    overlay.hidden = true;
    overlay.classList.remove('dock-sheet-backdrop', 'schedule-backdrop');
  };
  if (dockSheet && !reducedMotion.matches) {
    overlay.hidden = false;
    backdropMotion = overlay.animate([{ opacity }, { opacity: open ? 1 : 0 }], { duration: 200, easing: 'ease-out' });
    backdropMotion.onfinish = () => {
      backdropMotion = null;
      if (!open) hideBackdrop();
    };
  } else if (open) overlay.hidden = false;
  else hideBackdrop();
}

function startControlMorph(from, to, { sheet = false, reveal = null } = {}) {
  morphSurface.hidden = false;
  if (sheet) morphSurface.dataset.morph = 'sheet';
  else document.body.classList.add('quick-controls-morphing');
  const duration = sheet ? 255 : 245;
  const animation = morphSurface.animate([from, to], {
    duration, easing: 'cubic-bezier(.22,.82,.25,1)', fill: 'both',
  });
  if (reveal) controlReveal = reveal.animate([{ opacity: 0 }, { opacity: 0, offset: .25 }, { opacity: 1 }], { duration, fill: 'both' });
  controlMorph = animation;
  animation.onfinish = () => {
    if (controlMorph !== animation) return;
    stopControlMorph();
    if (sheet && !reveal && !openedSheet && !reducedMotion.matches) {
      for (const slot of dock.querySelectorAll('.nav-slot')) {
        slot.animate([{ opacity: .35 }, { opacity: 1 }], { duration: 105, easing: 'ease-out' });
      }
    }
  };
}

function setQuickActions(open, animate = true) {
  if (open && (!mobileLayout.matches || openedSheet)) return;
  const changed = open === quickActions.inert;
  const morph = changed && animate && mobileLayout.matches && currentView === 'today'
    && !reducedMotion.matches && document.activeElement !== quickAdd
    && !tasksView.classList.contains('quick-add-keyboard') && getComputedStyle(nav).transform === 'none';
  const from = morph ? quickSurfaceFrame(controlMorph ? morphSurface : open ? composer : quickActions) : null;
  if (changed || !animate) stopControlMorph();
  quickActions.inert = !open;
  composer.inert = open;
  nav.classList.toggle('quick-actions-open', open);
  if (open) {
    nav.classList.remove('nav-scrolled-away');
    setDestinationPicker(false);
  }
  quickActionsBtn.setAttribute('aria-expanded', open);
  for (const action of actionItems.children) action.hidden = byId(action.dataset.action).hidden;

  // Measure the outgoing drawer before collapsing an expanded category row.
  if (morph) startControlMorph(from, quickSurfaceFrame(open ? quickActions : composer));
  if (open) {
    if (document.documentElement.hasAttribute('data-keyboard-focus')) byId('closeQuickActions').focus({ preventScroll: true });
  } else if (filterRow.parentElement === quickActions) {
    filterRow.hidden = true;
    mobileFilter.setAttribute('aria-expanded', 'false');
  }
  if (!open) showDockChildren(null);
}

function updateMobileLayout() {
  setQuickActions(false, false);
  setDestinationPicker(false);
  setReach(false);
  filterRow.hidden = true;
  byId('filterBtn').setAttribute('aria-expanded', 'false');
  (mobileLayout.matches ? quickActions : filterHome).append(filterRow);
  if (!mobileLayout.matches) setQuickAddDestination(0);
}

quickActionsBtn.addEventListener('click', () => setQuickActions(quickActions.inert));
byId('closeQuickActions').addEventListener('click', () => {
  setQuickActions(false);
  quickActionsBtn.focus();
});
actionItems.addEventListener('click', event => {
  const action = event.target.closest('[data-action]');
  if (!action) return;
  if (action === mobileFilter) {
    toggleCategoryFilter();
    return;
  }
  setQuickActions(false);
  quickActionsBtn.focus({ preventScroll: true });
  byId(action.dataset.action).click();
});
document.addEventListener('pointerdown', event => {
  if (!quickActions.inert && !event.target.closest('#quickActions, #quickActionsBtn, .nav-btn.active')) setQuickActions(false);
});
let quickMenuDrag;
let suppressDockClick = false;
let dockChildParent;
let dockChildTimer;
let dockHoveredParent;

function dockActionAt(x, y) {
  if (quickActions.inert) return null;
  const previous = quickActions.querySelector('.gesture-target');
  if (previous && !previous.disabled && withinGestureTarget(previous, x, y, 5)) return previous;
  const target = document.elementFromPoint(x, y)?.closest('.quick-action, .quick-child');
  return target && !target.disabled && quickActions.contains(target) ? target : null;
}

function showDockChildren(parent) {
  clearTimeout(dockChildTimer);
  dockHoveredParent = null;
  if (dockChildParent === parent) return;
  dockChildParent?.removeAttribute('data-child-open');
  dockChildParent = parent;
  quickActionChildren.hidden = !parent;
  quickActionChildren.replaceChildren();
  if (!parent) return;
  parent.dataset.childOpen = '';
  const filters = parent === mobileFilter;
  quickActionChildren.setAttribute('aria-label', filters ? 'Filter shortcuts' : 'Settings shortcuts');
  const choices = filters
    ? Object.entries(categoryLabels).map(([key, label]) => ({
        label, key, pressed: hiddenCategories.has(key), run: () => filterRow.querySelector(`[data-key="${key}"]`).click(),
      }))
    : [
        { label: 'Light', pressed: document.documentElement.dataset.theme === 'light', run: () => applyTheme('light') },
        { label: 'Dark', pressed: document.documentElement.dataset.theme === 'dark', run: () => applyTheme('dark') },
        { label: 'Gist settings', run: () => openSettings('gistSettingsLabel') },
      ];
  for (const { label, key, pressed, run } of choices) {
    const child = document.createElement('button');
    child.type = 'button';
    child.className = 'quick-child';
    if (key) {
      child.classList.add('action-pill', 'category-choice');
      child.dataset.category = key;
      child.title = pressed ? 'Show ' + label : 'Hide ' + label;
      child.setAttribute('aria-description', pressed ? 'Currently hidden' : 'Currently visible');
    }
    child.textContent = label;
    if (pressed !== undefined) child.setAttribute('aria-pressed', pressed);
    child.addEventListener('click', () => {
      setQuickActions(false);
      quickActionsBtn.focus({ preventScroll: true });
      run();
    });
    quickActionChildren.append(child);
  }
}

function hoverDockParent(action) {
  const parent = action === mobileFilter || action === mobileSettings ? action : null;
  if (dockHoveredParent === parent) return;
  clearTimeout(dockChildTimer);
  dockHoveredParent = parent;
  if (parent && dockChildParent !== parent) {
    dockChildTimer = setTimeout(() => {
      if (quickMenuDrag?.opened && !quickActions.inert) showDockChildren(parent);
    }, 110);
  }
}

function highlightDockAction(action) {
  const previous = quickActions.querySelector('.gesture-target');
  if (previous !== action) {
    previous?.classList.remove('gesture-target');
    action?.classList.add('gesture-target');
  }
}

nav.addEventListener('pointerdown', event => {
  suppressDockClick = false;
  const button = event.target.closest('.nav-btn.active');
  if (button && event.pointerType === 'touch' && event.isPrimary && mobileLayout.matches) {
    quickMenuDrag = { id: event.pointerId, button, x: event.clientX, y: event.clientY };
  }
});

nav.addEventListener('pointermove', event => {
  if (quickMenuDrag?.id !== event.pointerId) return;
  if (!quickMenuDrag.opened) {
    const up = quickMenuDrag.y - event.clientY;
    if (up < Math.max(34, Math.abs(event.clientX - quickMenuDrag.x) * 1.2)) return;
    quickMenuDrag.opened = true;
    quickMenuDrag.button.setPointerCapture(event.pointerId);
    setQuickActions(true);
  }
  const action = dockActionAt(event.clientX, event.clientY);
  highlightDockAction(action);
  hoverDockParent(action);
});

nav.addEventListener('pointerup', event => {
  if (quickMenuDrag?.id !== event.pointerId) return;
  const { x, y, opened } = quickMenuDrag;
  const action = opened ? dockActionAt(event.clientX, event.clientY) : null;
  quickMenuDrag = null;
  highlightDockAction(null);
  hoverDockParent(null);
  if (opened) {
    suppressDockClick = true;
    if (action) {
      if (action === dockChildParent) showDockChildren(null);
      action.click();
    }
  } else {
    const distance = event.clientY - y;
    if (Math.abs(distance) < Math.max(34, Math.abs(event.clientX - x) * 1.2)) return;
    suppressDockClick = true;
    setQuickActions(distance < 0);
  }
});

nav.addEventListener('pointercancel', event => {
  if (quickMenuDrag?.id !== event.pointerId) return;
  quickMenuDrag = null;
  highlightDockAction(null);
  showDockChildren(null);
});
nav.addEventListener('click', event => {
  if (!suppressDockClick || event.detail === 0) return;
  suppressDockClick = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}, true);

attachListGestures();

taskScroll.addEventListener('scroll', () => {
  const top = taskScroll.scrollTop;
  if (top !== lastTaskScrollTop) {
    nav.classList.toggle('nav-scrolled-away', top > 50 && top > lastTaskScrollTop);
    lastTaskScrollTop = top;
  }
}, { passive: true });
nav.addEventListener('click', event => {
  const button = event.target.closest('[data-view]');
  if (button) switchView(button.dataset.view);
});
function focusNextRow(step) {
  const rows = taskRows();
  const index = rows.indexOf(document.activeElement.closest('.task-wrap'));
  focusRow(rows[index < 0 ? (step > 0 ? 0 : rows.length - 1)
    : Math.min(rows.length - 1, Math.max(0, index + step))]);
}

function reorderFocusedRow(step) {
  if (currentView !== 'today') return;
  const rows = taskRows();
  const index = rows.indexOf(document.activeElement.closest('.task-wrap'));
  if (index < 0 || !rows[index + step]) return;
  moveTaskInToday(rows[index].dataset.taskId, rows[index + step].dataset.taskId, step > 0);
}

function setSearchOpen(open) {
  searchWrap.classList.toggle('open', open);
  byId('searchBtn').setAttribute('aria-expanded', open);
  if (open) { setReach(false); search.focus(); }
  else { search.value = ''; render(); }
}

function editFocusedTask(action) {
  const row = document.activeElement.closest('.task-wrap');
  if (!row) {
    focusRow(taskRows()[0]);
    return;
  }
  const task = state.tasks.find(item => item.id === row.dataset.taskId);
  if (task) action(task);
}

function togglePriority(task) {
  const priority = task.priority === 'hi' ? 'md' : 'hi';
  state.tasks = state.tasks.map(item => item.id === task.id ? { ...item, priority } : item);
  persistTasks(priority === 'hi' ? 'High priority' : 'Normal priority', () => {
    state.tasks = state.tasks.map(item => {
      if (item.id !== task.id || item.priority !== priority) return item;
      const restored = { ...item };
      if (Object.hasOwn(task, 'priority')) restored.priority = task.priority;
      else delete restored.priority;
      return restored;
    });
    persistTasks('Undone');
  });
}

function undoLastAction() {
  const button = byId('undoBtn');
  if (!button.hidden) button.click();
}

function keyboardView(view) {
  switchView(view);
  focusRow(taskRows()[0]);
}

function toggleCategoryFilter(focusOptions = false) {
  if (currentView !== 'today') return;
  if (mobileLayout.matches && quickActions.inert) setQuickActions(true);
  filterRow.hidden = !filterRow.hidden;
  byId('filterBtn').setAttribute('aria-expanded', !filterRow.hidden);
  mobileFilter.setAttribute('aria-expanded', !filterRow.hidden);
  if (focusOptions) (filterRow.hidden ? (mobileLayout.matches ? mobileFilter : byId('filterBtn'))
    : filterRow.firstElementChild || byId('filterBtn')).focus();
}

function toggleReorder() {
  if (byId('reorderBtn').hidden || byId('reorderBtn').disabled) return;
  setReorderMode(!editingOrder);
  render();
}

const shortcutGroups = [
  ['Navigate', [
    ['1', ['1'], 'Finished', () => keyboardView('finished')],
    ['2', ['2'], 'Today', () => keyboardView('today')],
    ['3', ['3'], 'Upcoming', () => keyboardView('upcoming')],
    ['ArrowDown', ['↓', 'J'], 'Next task', () => focusNextRow(1), ['j']],
    ['ArrowUp', ['↑', 'K'], 'Previous task', () => focusNextRow(-1), ['k']],
    ['Home', ['Home'], 'First task', () => focusRow(taskRows()[0])],
    ['End', ['End'], 'Last task', () => focusRow(taskRows().at(-1))],
    ['/', ['/'], 'Search the current tab', () => setSearchOpen(true)],
    ['searchEnter', ['Enter in search'], 'Focus the first result'],
  ]],
  ['Work on tasks', [
    ['n', ['N'], 'Quick Add to Today', () => { if (currentView !== 'today') switchView('today'); quickAdd.focus(); }],
    ['shift+n', ['Shift + N'], 'Open the new-task editor', () => { if (currentView !== 'today') switchView('today'); openTaskEditor(); }],
    ['e', ['E', 'Enter on a task title'], 'Edit focused task', () => editFocusedTask(task => openTaskEditor(task, true))],
    ['x', ['X'], 'Finish or restore focused task', () => editFocusedTask(task => performTaskAction(task.id, task.done ? 'restore' : 'finish'))],
    ['m', ['M'], 'Move between Today and Upcoming, or reopen in Today', () => editFocusedTask(task => performTaskAction(task.id, currentView === 'today' ? 'upcoming' : 'today'))],
    ['p', ['P'], 'Toggle high priority', () => editFocusedTask(togglePriority)],
    ['shift+d', ['Shift + D'], 'Delete focused task', () => editFocusedTask(task => performTaskAction(task.id, 'delete'))],
    ['u', ['U', '⌘ / Ctrl + Z'], 'Undo the last task action while Undo is visible', undoLastAction],
    ['saveEditor', ['⌘ / Ctrl + Enter'], 'Save the task editor'],
  ]],
  ['List controls', [
    ['f', ['F'], 'Toggle Today category filters', () => toggleCategoryFilter(true)],
    ['shift+f', ['Shift + F'], 'Reset Today category filters', () => { if (currentView === 'today') byId('resetFilters').click(); }],
    ['r', ['R'], 'Toggle Today reorder mode', () => { toggleReorder(); if (editingOrder && !document.activeElement.closest('.task-wrap')) focusRow(taskRows()[0]); }],
    ['shift+ArrowUp', ['Shift + ↑'], 'Move focused Today task up', () => reorderFocusedRow(-1)],
    ['shift+ArrowDown', ['Shift + ↓'], 'Move focused Today task down', () => reorderFocusedRow(1)],
    ['s', ['S'], 'Open Settings', openSettings],
    ['shift+s', ['Shift + S'], 'Sync with GitHub', () => byId('refreshBtn').click()],
    ['?', ['?'], 'Open this shortcut list', () => openSheet('shortcutsSheet', 'closeShortcutsSheet')],
    ['Escape', ['Esc'], 'Close the current sheet, field, filter, or reorder mode'],
  ]],
];

const shortcuts = new Map();
const focusRoot = document.documentElement;
document.addEventListener('pointerdown', () => focusRoot.removeAttribute('data-keyboard-focus'), { capture: true, passive: true });
document.addEventListener('keydown', event => {
  const editing = event.target.closest('input, textarea, select, [contenteditable="true"]');
  if (event.isComposing || (editing && event.key !== 'Tab')) return;
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Unidentified', 'Process'].includes(event.key)) return;
  focusRoot.setAttribute('data-keyboard-focus', '');
}, true);
for (const [group, entries] of shortcutGroups) {
  const heading = document.createElement('h3');
  heading.textContent = group;
  const list = document.createElement('dl');
  for (const [key, labels, description, action, aliases = []] of entries) {
    if (action) for (const binding of [key, ...aliases]) shortcuts.set(binding, action);
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    for (const label of labels) {
      const kbd = document.createElement('kbd');
      kbd.textContent = label;
      term.append(kbd);
    }
    detail.textContent = description;
    list.append(term, detail);
  }
  byId('shortcutList').append(heading, list);
}

function handleEscape(target) {
  if (!rowGestureMenu.hidden) closeRowGesture(true);
  else if (openedSheet) closeSheet();
  else if (!destinationPicker.inert) {
    setDestinationPicker(false);
    if (target !== quickAdd) destinationButton.focus({ preventScroll: true });
  } else if (!quickActions.inert) {
    setQuickActions(false);
    quickActionsBtn.focus();
  } else if (tasksView.classList.contains('reach-active')) setReach(false);
  else if (!batchPreview.hidden) { closeBatchPreview(); byId('quickAddFullBtn').focus(); }
  else if (searchWrap.classList.contains('open')) {
    setSearchOpen(false);
    focusRow(taskRows()[0]);
  } else if (target === quickAdd) focusRow(taskRows()[0]);
  else if (!filterRow.hidden) toggleCategoryFilter(true);
  else if (editingOrder) toggleReorder();
  else return false;
  return true;
}

document.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing) return;
  const key = event.key;
  const command = (event.metaKey || event.ctrlKey) && !event.altKey;
  if (!openedSheet && desktopWorkspace.matches && desktop) {
    if (!desktop.handleKey(event) && key === 'Escape' && search.value) {
      event.preventDefault();
      setSearchOpen(false);
    }
    return;
  }
  if (key === 'Escape' && handleEscape(event.target)) { event.preventDefault(); return; }

  if (openedSheet) {
    if (command && key === 'Enter' && openedSheet.id === 'addSheet') {
      event.preventDefault();
      byId('taskForm').requestSubmit();
    } else if (key === 'Tab') {
      const controls = [...openedSheet.querySelectorAll('button, input, textarea, select, summary')]
        .filter(control => !control.disabled && control.getClientRects().length);
      const boundary = event.shiftKey ? controls[0] : controls.at(-1);
      if (document.activeElement === boundary) {
        event.preventDefault();
        (event.shiftKey ? controls.at(-1) : controls[0]).focus();
      }
    }
    return;
  }
  if (event.target === search && (key === 'Enter' || key === 'ArrowDown')) {
    event.preventDefault();
    focusRow(taskRows()[0]);
    return;
  }
  if (event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
  if (command && !event.shiftKey && key.toLowerCase() === 'z' && !byId('undoBtn').hidden) {
    event.preventDefault();
    undoLastAction();
    return;
  }
  if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && /^[123]$/.test(key)) {
    event.preventDefault();
    keyboardView(viewOrder[Number(key) - 1]);
    return;
  }
  if (!shortcutKeysEnabled || event.metaKey || event.ctrlKey || event.altKey) return;
  const binding = key === '?' ? key : (event.shiftKey ? 'shift+' : '') + (key.length === 1 ? key.toLowerCase() : key);
  const action = shortcuts.get(binding);
  if (!action) return;
  event.preventDefault();
  if (!event.repeat || ['ArrowUp', 'ArrowDown', 'j', 'k', 'shift+ArrowUp', 'shift+ArrowDown'].includes(binding)) action();
});

function setQuickAddDestination(index, announce = false, position = index) {
  quickAddDestination = index;
  const label = quickAddDestinations[index];
  destinationButton.querySelector('span').textContent = label;
  destinationButton.setAttribute('aria-label', 'Add to ' + label + '. Change destination');
  destinationButton.dataset.destination = index;
  paintDestination(position);
  for (const [choiceIndex, choice] of [...destinationPicker.children].entries()) {
    choice.setAttribute('aria-pressed', choiceIndex === index);
  }
  quickAdd.setAttribute('aria-label', 'Add a task for ' + label.toLowerCase());
  if (announce) byId('quickAddStatus').textContent = 'Next task goes to ' + label;
  updateQuickAddPreview();
}

function quickAddSchedule(token, today) {
  if (token === '!today' || token === '!someday') return token.slice(1);
  const shifted = new Date(today);
  if (token === '!tom' || token === '!tomorrow') {
    shifted.setDate(today.getDate() + 1);
    return localISO(shifted);
  }

  const weekdays = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const name = token.slice(1);
  const weekday = weekdays.findIndex(day => name === day || name === day.slice(0, 3));
  if (weekday !== -1) {
    shifted.setDate(today.getDate() + ((weekday - today.getDay() + 7) % 7 || 7));
    return localISO(shifted);
  }

  const match = /^!(\d{1,2})\/(\d{1,2})$/.exec(token);
  if (!match) return;
  const month = Number(match[1]) - 1;
  const day = Number(match[2]);
  // A leap year validates month/day before searching for the next occurrence.
  const example = new Date(2000, month, day);
  if (example.getMonth() !== month || example.getDate() !== day) return;
  const todayISO = localISO(today);
  for (let year = today.getFullYear(); year <= today.getFullYear() + 8; year++) {
    const date = new Date(year, month, day, 12);
    if (date.getMonth() === month && date.getDate() === day && localISO(date) > todayISO) return localISO(date);
  }
}

function parseQuickAdd(value, today = new Date()) {
  const directives = {};
  const aliases = { '@ps': 'personal', '@personal': 'personal', '@wk': 'work', '@work': 'work' };
  let title = value.trim();
  // Only consume a trailing shorthand suffix so ordinary task text stays intact.
  let match;
  while ((match = /(?:^|\s)([@!#]\S+)$/.exec(title))) {
    const token = match[1].toLowerCase();
    if (Object.hasOwn(aliases, token)) directives.category ??= aliases[token];
    else if (token === '#high') directives.high = true;
    else {
      const schedule = token.startsWith('!') && quickAddSchedule(token, today);
      if (!schedule) break;
      directives.schedule ??= schedule;
    }
    title = title.slice(0, match.index).trimEnd();
  }
  return { title, ...directives };
}

function quickDestinationLabel(schedule) {
  if (!schedule) return quickAddDestinations[quickAddDestination];
  if (schedule === 'today') return 'Today';
  if (schedule === 'someday') return 'Someday';
  if (schedule === calendarDate(1)) return 'Tomorrow';
  const options = { weekday: 'short', month: 'short', day: 'numeric' };
  const date = new Date(schedule + 'T12:00:00');
  if (date.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
  return date.toLocaleDateString(undefined, options);
}

function updateQuickAddPreview() {
  const directives = parseQuickAdd(quickAdd.value);
  const { title, schedule, category, high } = desktopWorkspace.matches && desktop
    ? { ...desktop.captureOptions(), ...directives } : directives;
  quickAddSubmit.hidden = !title;
  const visible = title && (directives.schedule || directives.category || high);
  quickAddPreview.hidden = !visible;
  if (!visible) return;
  const heading = document.createElement('strong');
  heading.textContent = title;
  const details = [quickDestinationLabel(schedule), categoryLabels[category], high && 'High priority'].filter(Boolean);
  const summary = document.createElement('span');
  summary.textContent = details.join(' · ');
  quickAddPreview.replaceChildren(heading, summary);
}

function newQuickTask(title, capture = {}) {
  const schedule = capture.schedule ?? ['today', calendarDate(1), 'someday'][quickAddDestination];
  const task = {
    id: uid(), title, pinnedToday: schedule === 'today', done: false,
    priority: capture.high ? 'hi' : 'md', categories: capture.category ? [capture.category] : [],
  };
  if (schedule === 'someday') task.placement = 'someday';
  else if (schedule !== 'today') task.scheduledFor = schedule;
  return task;
}

const destinationWheel = destinationPicker.parentElement;
const destinationCount = quickAddDestinations.length;
const destinationStep = 36;
let wheelPosition = 0;
let wheelFrame = 0;
let destinationDrag;
let suppressDestinationClick = false;

function wrapDestination(index) {
  return (index % destinationCount + destinationCount) % destinationCount;
}

function paintDestination(position) {
  wheelPosition = position;
  for (const [index, choice] of [...destinationPicker.children].entries()) {
    const offset = wrapDestination(index - position + 1.5) - 1.5;
    const distance = Math.abs(offset);
    choice.style.setProperty('--wheel-y', offset * destinationStep + 'px');
    choice.style.setProperty('--wheel-angle', -offset * 24 + 'deg');
    choice.style.setProperty('--wheel-scale', 1 - distance * .17);
    choice.style.setProperty('--wheel-opacity', Math.max(0, Math.min(1, (1.5 - distance) * 1.45)));
    const centered = index === wrapDestination(Math.round(position));
    choice.style.zIndex = centered ? '2' : '1';
    choice.classList.toggle('preview', centered);
  }
}

function setDestinationPicker(open) {
  if (open && (!mobileLayout.matches || openedSheet)) return;
  cancelAnimationFrame(wheelFrame);
  destinationPicker.inert = !open;
  destinationPicker.classList.remove('rolling');
  destinationButton.setAttribute('aria-expanded', open);
  paintDestination(quickAddDestination);
}

function chooseDestination(position) {
  const index = wrapDestination(position);
  const from = wheelPosition;
  setQuickAddDestination(index, true, from);
  if (reducedMotion.matches || Math.abs(position - from) < .015) {
    setDestinationPicker(false);
    return;
  }
  cancelAnimationFrame(wheelFrame);
  destinationPicker.classList.add('rolling');
  const started = performance.now();

  function snap(now) {
    const t = Math.min(1, (now - started) / 185);
    paintDestination(from + (position - from) * (1 - (1 - t) ** 3));
    if (t < 1) wheelFrame = requestAnimationFrame(snap);
    else setDestinationPicker(false);
  }

  wheelFrame = requestAnimationFrame(snap);
}

function selectWheelChoice(choice) {
  const index = Number(choice.dataset.destination);
  const offset = wrapDestination(index - wheelPosition + 1.5) - 1.5;
  const restoreFocus = document.activeElement !== quickAdd;
  chooseDestination(Math.round(wheelPosition + offset));
  if (restoreFocus) destinationButton.focus({ preventScroll: true });
}

function destinationIcon(label) {
  const glyph = destinationGlyphs[label === 'Schedule' ? 'Pick a date' : label];
  return `<svg class="destination-icon" viewBox="0 0 16 16" aria-hidden="true">${glyph}</svg>`;
}

for (const [index, label] of quickAddDestinations.entries()) {
  const choice = document.createElement('button');
  choice.type = 'button';
  choice.innerHTML = destinationIcon(label);
  choice.append(label);
  choice.dataset.destination = index;
  choice.setAttribute('aria-pressed', index === 0);
  choice.addEventListener('click', event => {
    if (suppressDestinationClick && event.detail > 0) return;
    selectWheelChoice(choice);
  });
  destinationPicker.append(choice);
}

destinationPicker.addEventListener('keydown', event => {
  const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  const next = Math.round(wheelPosition) + step;
  destinationPicker.children[wrapDestination(next)].focus();
  paintDestination(next);
});

destinationWheel.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  suppressDestinationClick = false;
  if (document.activeElement === quickAdd || event.pointerType === 'touch') event.preventDefault();
  if (event.pointerType !== 'touch') return;
  const button = event.target.closest('button');
  if (!button) return;
  const wasOpen = !destinationPicker.inert;
  if (!wasOpen) setDestinationPicker(true);
  cancelAnimationFrame(wheelFrame);
  destinationDrag = {
    id: event.pointerId, y: event.clientY, origin: wheelPosition, wasOpen,
    lastY: event.clientY, lastAt: event.timeStamp, speed: 0,
  };
  button.setPointerCapture(event.pointerId);
});
destinationWheel.addEventListener('pointermove', event => {
  if (destinationDrag?.id !== event.pointerId || destinationPicker.inert) return;
  const distance = destinationDrag.y - event.clientY;
  if (Math.abs(distance) < 5 && !destinationDrag.moved) return;
  const elapsed = event.timeStamp - destinationDrag.lastAt;
  if (elapsed > 0 && event.clientY !== destinationDrag.lastY) {
    destinationDrag.speed = (destinationDrag.lastY - event.clientY) / elapsed;
    destinationDrag.lastAt = event.timeStamp;
    destinationDrag.lastY = event.clientY;
  }
  destinationDrag.moved = true;
  destinationPicker.classList.add('rolling');
  paintDestination(destinationDrag.origin + distance / destinationStep);
});
destinationWheel.addEventListener('pointerup', event => {
  if (destinationDrag?.id !== event.pointerId) return;
  const { y, origin, lastAt, speed, wasOpen, moved } = destinationDrag;
  destinationDrag = null;
  suppressDestinationClick = true;
  if (destinationPicker.inert) return;
  if (!moved) {
    if (wasOpen && event.target === destinationButton) setDestinationPicker(false);
    else if (destinationPicker.contains(event.target)) selectWheelChoice(event.target);
    return;
  }
  const momentum = event.timeStamp - lastAt < 90 ? Math.max(-16, Math.min(16, speed * 35)) : 0;
  chooseDestination(Math.round(origin + (y - event.clientY + momentum) / destinationStep));
});
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  destinationWheel.addEventListener(eventName, event => {
    if (destinationDrag?.id !== event.pointerId) return;
    destinationDrag = null;
    setDestinationPicker(false);
  });
}
function toggleDestinationPicker(focusChoice) {
  setDestinationPicker(destinationPicker.inert);
  if (focusChoice && !destinationPicker.inert) {
    requestAnimationFrame(() => {
      if (!destinationPicker.inert) destinationPicker.children[quickAddDestination].focus();
    });
  }
}

destinationButton.addEventListener('keydown', event => {
  if (!['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault();
  if (!event.repeat) toggleDestinationPicker(true);
});
destinationButton.addEventListener('click', event => {
  if (suppressDestinationClick && event.detail > 0) return;
  toggleDestinationPicker(event.detail === 0);
});
document.addEventListener('pointerdown', event => {
  if (!destinationPicker.inert && !event.target.closest('.quick-destination')) setDestinationPicker(false);
});
const visualViewport = window.visualViewport;
const touchScreen = matchMedia('(pointer: coarse)');
const standaloneCapture = navigator.standalone === true;
const viewportRoot = document.documentElement;
let restingViewportHeight = visualViewport?.height ?? window.innerHeight;
let layoutWidth = viewportRoot.clientWidth;
let composerViewportFrame = 0;
let keyboardPreparation;
let keyboardDismissal;

function updateComposerViewport() {
  composerViewportFrame = 0;
  const viewportHeight = visualViewport?.height ?? window.innerHeight;
  const { clientHeight, clientWidth } = viewportRoot;
  const focused = document.activeElement === quickAdd && mobileLayout.matches && touchScreen.matches;
  if (clientWidth !== layoutWidth) {
    layoutWidth = clientWidth;
    restingViewportHeight = viewportHeight;
  } else if (!focused && !keyboardDismissal) restingViewportHeight = Math.max(restingViewportHeight, viewportHeight);

  const offsetTop = visualViewport?.offsetTop ?? 0;
  const visibleBottom = viewportHeight + offsetTop;
  const unzoomed = Math.abs((visualViewport?.scale ?? 1) - 1) < .05;
  const coveredHeight = Math.max(clientHeight - visibleBottom, restingViewportHeight - viewportHeight);
  if (openedSheet?.classList.contains('dock-sheet') && mobileLayout.matches) {
    const sheetKeyboard = unzoomed && coveredHeight > 105;
    if (sheetKeyboard) {
      if (morphSurface.dataset.morph === 'sheet') stopControlMorph();
      openedSheet.style.setProperty('--sheet-keyboard-inset', Math.max(0, clientHeight - visibleBottom) + 'px');
      openedSheet.style.setProperty('--sheet-visible-height', Math.floor(viewportHeight - 24) + 'px');
    } else {
      openedSheet.style.removeProperty('--sheet-keyboard-inset');
      openedSheet.style.removeProperty('--sheet-visible-height');
    }
  }
  if (keyboardDismissal && (coveredHeight <= 24 || !mobileLayout.matches || openedSheet)) clearKeyboardDismissal();
  const keyboard = unzoomed && ((focused && coveredHeight > 105) || Boolean(keyboardDismissal));

  const pinStandalonePage = standaloneCapture && unzoomed && (focused || keyboard);
  const wasPinned = viewportRoot.classList.contains('quick-add-standalone-focus');
  viewportRoot.classList.toggle('quick-add-standalone-focus', pinStandalonePage);
  if ((pinStandalonePage || wasPinned) && window.scrollY) window.scrollTo(0, 0);
  // Follow the visual viewport once the keyboard has actually reduced its height.
  if (pinStandalonePage && keyboard) tasksView.style.setProperty('--quick-add-page-pan', window.scrollY + offsetTop + 'px');
  else tasksView.style.removeProperty('--quick-add-page-pan');

  // Measure the fixed positioning boundary independently of the standalone body's height.
  const fixedBottom = keyboard
    ? composer.getBoundingClientRect().bottom + parseFloat(getComputedStyle(composer).bottom)
    : clientHeight;
  tasksView.classList.toggle('quick-add-keyboard', keyboard);
  if (keyboard) {
    tasksView.style.setProperty('--quick-add-keyboard-inset', Math.max(0, fixedBottom - visibleBottom) + 'px');
    finishKeyboardPreparation();
  } else {
    tasksView.style.removeProperty('--quick-add-keyboard-inset');
  }
}

function queueComposerViewport() {
  if (!composerViewportFrame) composerViewportFrame = requestAnimationFrame(updateComposerViewport);
}

function finishKeyboardPreparation() {
  clearTimeout(keyboardPreparation);
  tasksView.classList.remove('quick-add-preparing');
}

function clearKeyboardDismissal() {
  clearTimeout(keyboardDismissal);
  keyboardDismissal = undefined;
}

function useStandaloneCapture() {
  return standaloneCapture && mobileLayout.matches && touchScreen.matches
    && Math.abs((visualViewport?.scale ?? 1) - 1) < .05;
}

function prepareStandaloneComposer() {
  // Pre-position the field before requesting focus so WebKit measures it above the dock.
  tasksView.style.setProperty('--quick-add-start-bottom', Math.round(restingViewportHeight * .48) + 'px');
  viewportRoot.classList.add('quick-add-standalone-focus');
  tasksView.classList.add('quick-add-preparing');
  clearTimeout(keyboardPreparation);
  keyboardPreparation = setTimeout(finishKeyboardPreparation, 550);
}

quickAdd.addEventListener('pointerdown', event => {
  if (event.pointerType === 'touch' && useStandaloneCapture() && document.activeElement !== quickAdd) {
    event.preventDefault();
  }
});
quickAdd.addEventListener('click', event => {
  if (!useStandaloneCapture() || document.activeElement === quickAdd) return;
  event.preventDefault();
  prepareStandaloneComposer();
  quickAdd.focus({ preventScroll: true });
  queueComposerViewport();
});
quickAdd.addEventListener('focus', () => {
  clearKeyboardDismissal();
  setReach(false);
  setQuickActions(false, false);
  if (useStandaloneCapture() && !tasksView.classList.contains('quick-add-preparing')) prepareStandaloneComposer();
  queueComposerViewport();
});
quickAdd.addEventListener('blur', () => {
  finishKeyboardPreparation();
  tasksView.style.removeProperty('--quick-add-start-bottom');
  if (useStandaloneCapture() && tasksView.classList.contains('quick-add-keyboard')) {
    // Leave the composer and dock in their keyboard state during the native exit animation.
    keyboardDismissal = setTimeout(() => {
      clearKeyboardDismissal();
      queueComposerViewport();
    }, 550);
  }
  queueComposerViewport();
});
document.addEventListener('focusin', event => {
  if (!keyboardDismissal || event.target === quickAdd) return;
  if (openedSheet || event.target.matches('input, textarea, [contenteditable="true"]')) {
    clearKeyboardDismissal();
    queueComposerViewport();
  }
});
visualViewport?.addEventListener('resize', queueComposerViewport, { passive: true });
visualViewport?.addEventListener('scroll', queueComposerViewport, { passive: true });
window.addEventListener('scroll', queueComposerViewport, { passive: true });
window.addEventListener('resize', () => {
  if (!mobileLayout.matches) {
    finishKeyboardPreparation();
    viewportRoot.classList.remove('quick-add-standalone-focus');
  }
  stopControlMorph();
  queueComposerViewport();
}, { passive: true });
reducedMotion.addEventListener('change', stopControlMorph);
updateMobileLayout();
mobileLayout.addEventListener('change', updateMobileLayout);

function closeBatchPreview() {
  batchPreview.hidden = true;
  batchTitles = [];
}

quickAdd.addEventListener('paste', event => {
  const text = event.clipboardData?.getData('text/plain') || '';
  const titles = text.split(/\r\n|\n|\r/).map(line => line.trim()
    .replace(/^(?:[-*•‣▪–]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/^\[[ xX]\]\s+/, '').trim()).filter(Boolean);
  if (titles.length < 2) return;
  event.preventDefault();
  batchTitles = titles;
  byId('batchTaskList').replaceChildren(...titles.map(title => {
    const item = document.createElement('li');
    item.textContent = title;
    return item;
  }));
  byId('confirmBatchBtn').textContent = 'Add ' + titles.length + ' tasks';
  batchPreview.hidden = false;
  byId('confirmBatchBtn').focus({ preventScroll: true });
});

byId('cancelBatchBtn').addEventListener('click', () => {
  closeBatchPreview();
  byId('quickAddFullBtn').focus();
});
byId('confirmBatchBtn').addEventListener('click', () => {
  if (!batchTitles.length) return;
  const capture = desktopWorkspace.matches ? desktop.captureOptions() : {};
  const destination = quickDestinationLabel(capture.schedule);
  const batch = batchTitles.map(title => newQuickTask(title, capture));
  if (desktopWorkspace.matches) desktop.resetCapture();
  setQuickAddDestination(0);
  setDestinationPicker(false);
  state.tasks = [...batch, ...state.tasks];
  closeBatchPreview();
  byId('quickAddFullBtn').focus();
  persistTasks('Added ' + batch.length + ' tasks to ' + destination, () => {
    const added = new Map(batch.map(task => [task.id, task]));
    state.tasks = state.tasks.filter(task => !added.has(task.id)
      || JSON.stringify(task) !== JSON.stringify(added.get(task.id)));
    persistTasks('Undone');
  });
  highlightNewTasks(batch.map(task => task.id));
});
linkInput.addEventListener('input', () => linkInput.setCustomValidity(''));

function highlightNewTasks(ids, delay = 0) {
  const added = new Set(ids);
  for (const wrap of taskRows()) {
    if (!added.has(wrap.dataset.taskId)) continue;
    const row = wrap.querySelector('.task');
    row.animate([
      { backgroundColor: 'var(--task-added)', offset: 0 },
      { backgroundColor: 'var(--task-added)', offset: .42 },
      { backgroundColor: 'var(--bg-surface)' },
    ], { delay, duration: 560, easing: reducedMotion.matches ? 'steps(1, end)' : 'ease-out', fill: 'backwards' });
  }
}

function clearQuickAdd() {
  quickAdd.value = '';
  quickAddSubmit.hidden = true;
  setQuickAddDestination(0);
  setDestinationPicker(false);
}

quickAdd.addEventListener('input', updateQuickAddPreview);
let keepDesktopCapture = false;
quickAdd.addEventListener('keydown', event => {
  if (!desktopWorkspace.matches || event.key !== 'Enter' || !event.shiftKey || event.isComposing) return;
  event.preventDefault();
  keepDesktopCapture = true;
  quickAdd.form.requestSubmit();
  keepDesktopCapture = false;
});
quickAddSubmit.addEventListener('pointerdown', event => {
  if (document.activeElement === quickAdd) event.preventDefault();
});
byId('quickAddForm').addEventListener('submit', event => {
  event.preventDefault();
  const parsed = parseQuickAdd(quickAdd.value);
  const onDesktop = desktopWorkspace.matches;
  const capture = onDesktop ? { ...desktop.captureOptions(), ...parsed } : parsed;
  if (!capture.title) return;
  const destination = quickDestinationLabel(capture.schedule);
  const task = newQuickTask(capture.title, capture);
  state.tasks.unshift(task);
  clearQuickAdd();
  if (onDesktop) {
    if (keepDesktopCapture) quickAdd.focus({ preventScroll: true });
    else {
      desktop.resetCapture();
      if (quickAdd.form.contains(document.activeElement)) document.activeElement.blur();
    }
    persistTasks();
    byId('quickAddStatus').textContent = 'Added ' + capture.title + ' to ' + destination;
    showToast('Added to ' + destination);
    return;
  }
  const touch = !matchMedia('(pointer: fine)').matches;
  if (document.activeElement !== quickAdd) quickAdd.focus({ preventScroll: true });
  persistTasks();

  const row = taskRows().find(item => item.dataset.taskId === task.id);
  if (row) {
    taskScroll.scrollTop = 0;
    const visibleBottom = taskScroll.getBoundingClientRect().bottom - (touch ? 100 : 0);
    taskScroll.scrollTop += Math.max(0, row.getBoundingClientRect().bottom - visibleBottom);
    byId('quickAddStatus').replaceChildren(document.createTextNode('Added ' + capture.title + ' to ' + destination));
    highlightNewTasks([task.id], touch ? 220 : 0);
  } else {
    showToast('Added to ' + destination);
  }
});
byId('quickAddFullBtn').addEventListener('click', () => { closeBatchPreview(); openTaskEditor(); });
byId('taskForm').addEventListener('submit', saveTask);
byId('deleteTaskBtn').addEventListener('click', () => { closeSheet(); performTaskAction(state.editingId, 'delete'); });
byId('mobileMoveBtn').addEventListener('click', () => {
  closeSheet();
  if (currentView === 'today') openScheduleSheet(state.editingId);
  else performTaskAction(state.editingId, 'today');
});
byId('rescheduleBtn').addEventListener('click', () => {
  closeSheet();
  openScheduleSheet(state.editingId);
});
for (const button of schedulePresetButtons) {
  button.addEventListener('click', () => saveSchedule(calendarDate(schedulePresets()[button.dataset.schedule])));
}
byId('scheduleSomeday').addEventListener('click', () => saveSchedule());
scheduleInput.addEventListener('change', () => {
  const day = scheduleOffset(scheduleInput.value);
  if (day >= 1) {
    scheduleLimit = Math.max(scheduleLimit, day);
    paintSchedule(day);
  }
});
byId('scheduleForm').addEventListener('submit', event => {
  event.preventDefault();
  scheduleInput.min = calendarDate(1);
  if (scheduleInput.reportValidity()) saveSchedule(scheduleInput.value || calendarDate(scheduleSelected));
});
byId('recurFrequency').addEventListener('change', updateRepeatField);
for (const id of ['overlay', 'closeAddSheet', 'closeScheduleSheet', 'closeCategorySheet', 'closeSettingsSheet', 'closeShortcutsSheet']) byId(id).addEventListener('click', closeSheet);
for (const id of ['settingsBtn', 'dockSettingsBtn']) byId(id).addEventListener('click', () => openSettings());
byId('reorderBtn').addEventListener('click', toggleReorder);
byId('filterBtn').addEventListener('click', () => toggleCategoryFilter());
byId('keyboardShortcutsBtn').addEventListener('click', () => {
  closeSheet();
  openSheet('shortcutsSheet', 'closeShortcutsSheet');
});
byId('shortcutKeysEnabled').checked = shortcutKeysEnabled;
document.documentElement.classList.toggle('shortcuts-disabled', !shortcutKeysEnabled);
byId('shortcutKeysEnabled').addEventListener('change', event => {
  shortcutKeysEnabled = event.target.checked;
  document.documentElement.classList.toggle('shortcuts-disabled', !shortcutKeysEnabled);
  try { localStorage.setItem('kw_shortcuts_enabled', String(shortcutKeysEnabled)); } catch {}
});
byId('resetFilters').addEventListener('click', () => { hiddenCategories.clear(); saveFilters(); (mobileLayout.matches ? quickActionsBtn : byId('filterBtn')).focus(); });
byId('searchBtn').addEventListener('click', () => setSearchOpen(!searchWrap.classList.contains('open')));
search.addEventListener('focus', () => {
  searchWrap.classList.add('open');
  byId('searchBtn').setAttribute('aria-expanded', 'true');
});
search.addEventListener('input', render);
byId('refreshBtn').addEventListener('click', () => {
  if (state.settings.ghToken && state.settings.ghGistId) { ghFetch(); showToast('Syncing…'); }
  else showToast('Set up sync in Settings');
});
byId('settingsSheet').addEventListener('click', event => {
  const button = event.target.closest('.theme-swatch');
  if (button) applyTheme(button.dataset.theme);
});
byId('saveSettingsBtn').addEventListener('click', async () => {
  state.settings.ghGistId = byId('ghGistId').value.trim();
  state.settings.ghToken = byId('ghToken').value.trim();
  saveSettings(false);
  if (!state.settings.ghGistId || !state.settings.ghToken) {
    byId('ghStatusText').textContent = 'Sync is off';
    restingStatus();
    return;
  }
  byId('ghStatusText').textContent = 'Testing connection…';
  const connected = await testGhConnection();
  byId('ghStatusText').textContent = connected ? 'Connected' : 'Connection failed · check credentials';
  if (connected) ghFetch();
});
function tasksForBoard(today, category, query) {
  const buckets = { today: [], upcoming: [], finished: [] };
  const todayOrder = new Map(todayTasks(today).map((task, index) => [task.id, index]));
  for (const task of state.tasks) {
    const key = taskCategory(task);
    if (category && category !== key) continue;
    if (query && ![task.title || task.text, task.note, task.link, categoryLabels[key]]
      .join(' ').toLowerCase().includes(query)) continue;
    buckets[taskView(task, today)].push(task);
  }
  buckets.today.sort((a, b) => todayOrder.get(a.id) - todayOrder.get(b.id));
  buckets.upcoming.sort((a, b) => (upcomingDate(a) || '9999').localeCompare(upcomingDate(b) || '9999'));
  buckets.finished.sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
  return buckets;
}

on('data-pulled', render);
let renderedDay = localISO();
function refreshCalendar() {
  if (document.hidden || openedSheet) return;
  const day = localISO();
  if (renderedDay === day) return;
  renderedDay = day;
  render();
}
document.addEventListener('visibilitychange', refreshCalendar);
let lastDesktopFocusSync = 0;
window.addEventListener('focus', () => {
  if (!desktopWorkspace.matches) return;
  refreshCalendar();
  if (state.settings.ghToken && state.settings.ghGistId && Date.now() - lastDesktopFocusSync > 5000) {
    lastDesktopFocusSync = Date.now();
    ghFetch();
  }
});
setInterval(refreshCalendar, 30_000);
setInterval(() => {
  if (desktopWorkspace.matches && !document.hidden && state.settings.ghToken && state.settings.ghGistId) ghFetch();
}, 45_000);

loadLocal();
initSync();
applyTheme(document.documentElement.dataset.theme);
buildCategoryFilters();
desktop = createWorkspace({
  today: localISO, date: calendarDate, tasksForBoard, upcomingDate, taskView, categoryLabels,
  reduced: reducedMotion, render, search, quickAdd,
  previewCapture: updateQuickAddPreview,
  clearSearch: () => setSearchOpen(false),
  shortcutsEnabled: () => shortcutKeysEnabled,
  getTask: id => state.tasks.find(task => task.id === id),
  makeRow: (task, today, tomorrow, view) => makeTaskRow(task, today, tomorrow, view, true),
  reorder: moveTaskInToday,
  perform: performTaskActions, schedule: openScheduleSheet, scheduleDestination: currentScheduleDestination,
  edit: openTaskEditor, category: openCategorySheet, priority: togglePriority, undo: undoLastAction,
  sync: () => byId('refreshBtn').click(), settings: openSettings, toast: showToast,
  shortcuts: () => openSheet('shortcutsSheet', 'closeShortcutsSheet'),
});
let lastMobileView = currentView;
function updateWorkspaceLayout() {
  if (desktopWorkspace.matches) lastMobileView = currentView;
  desktop.setActive(desktopWorkspace.matches);
  document.documentElement.classList.toggle('desktop-workspace', desktopWorkspace.matches);
  switchView(desktopWorkspace.matches ? 'today' : lastMobileView);
}
desktopWorkspace.addEventListener('change', updateWorkspaceLayout);
updateWorkspaceLayout();

function playLaunchEntrance() {
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const isDesktop = desktopWorkspace.matches;
  if ((!isDesktop && (!installed || !mobileLayout.matches)) || reducedMotion.matches || document.hidden) return;
  const header = tasksView.querySelector('.header');
  const parts = isDesktop ? [
    [header, '0 -7px', '0 0', 0, 210],
    ...[...byId('desktopBoard').children].map((column, i) => [column, '0 9px', '0 -1px', 10 + i * 16, 240]),
    [composer, '0 10px', '0 -1px', 35, 240],
  ] : [
    [header, '0 -9px', '0 1px', 0, 230],
    [taskList, '12px 0', '-1px 0', 16, 250],
    [composer, '0 12px', '0 -2px', 28, 255],
    [nav, '0 12px', '0 -2px', 28, 255],
  ];
  const animations = parts.map(([element, start, overshoot, delay, duration]) => element.animate([
    { translate: start, opacity: .86, easing: 'cubic-bezier(.2,.82,.27,1)' },
    { offset: .76, translate: overshoot, opacity: 1, easing: 'ease-out' },
    { translate: '0 0', opacity: 1 },
  ], { delay, duration, fill: 'backwards' }));

  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  function stop() {
    listeners.abort();
    for (const animation of animations) animation.cancel();
  }
  // Interactions take ownership immediately, including if a user taps Quick Add mid-entrance.
  for (const event of ['pointerdown', 'keydown', 'focusin', 'visibilitychange']) {
    document.addEventListener(event, stop, options);
  }
  window.addEventListener('pagehide', stop, options);
  reducedMotion.addEventListener('change', stop, options);
  mobileLayout.addEventListener('change', stop, options);
  desktopWorkspace.addEventListener('change', stop, options);
  Promise.allSettled(animations.map(animation => animation.finished)).then(() => listeners.abort());
}

playLaunchEntrance();
if (state.settings.ghToken && state.settings.ghGistId) ghFetch();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Offline setup failed:', error));
}
