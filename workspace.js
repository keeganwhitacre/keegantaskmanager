const columns = [['finished', 'Completed'], ['today', 'Today'], ['upcoming', 'Future']];
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
const icons = {
  finish: '<path d="m5 12 4 4L19 6"/>',
  schedule: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M4 10h16M8 4v4m8-4v4"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>',
  edit: '<path d="m4 16 11-11 4 4L8 20H4Zm9-9 4 4"/>',
  category: '<path d="M3 4h8l9 9-7 7-10-10V4Zm4 4h.01"/>',
  today: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  delete: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13m-8 3v7m4-7v7"/>',
  sidebar: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><path d="M9 5v14"/>',
  tomorrow: '<path d="M3 19h18M6 15a6 6 0 0 1 12 0M12 3v3M4 8l2 2m12 0 2-2"/>',
  someday: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
};

function button(label, className, icon) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  if (icon) {
    node.setAttribute('aria-label', label);
    node.title = label;
    node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[icon]}</svg>`;
  } else node.textContent = label;
  return node;
}

export function createWorkspace(api) {
  const board = document.getElementById('desktopBoard');
  const panel = document.getElementById('scheduleSheet');
  const panelHome = panel.parentNode;
  const nextPanel = panel.nextSibling;
  const categories = document.createElement('div');
  categories.id = 'workspaceFilters';
  categories.setAttribute('role', 'group');
  categories.setAttribute('aria-label', 'Filter tasks');
  const tools = button('Quick actions', 'icon-btn', 'more');
  tools.id = 'workspaceActions';
  tools.setAttribute('aria-expanded', 'false');
  const actions = document.createElement('div');
  actions.id = 'workspaceActionMenu';
  actions.hidden = true;
  tools.setAttribute('aria-controls', actions.id);
  const header = document.querySelector('#tasksView > .header');
  header.append(categories, tools, actions);
  const searchButton = button('Open task search (/)', 'workspace-search-toggle');
  searchButton.setAttribute('aria-label', 'Open task search');
  searchButton.title = 'Search (/)';
  searchButton.replaceChildren(header.querySelector('.desktop-search-icon'));
  api.search.before(searchButton);
  searchButton.addEventListener('click', () => api.search.focus());
  const captureControls = document.createElement('div');
  captureControls.className = 'workspace-capture-controls';
  const [captureDestination, captureCategory] = [
    ['Destination', [['today', 'Today'], ['tomorrow', 'Tomorrow'], ['someday', 'Someday']]],
    ['Category', [['', 'Category'], ...Object.entries(api.categoryLabels)]],
  ].map(([label, choices], pickerIndex) => {
    const picker = document.createElement('div');
    picker.className = 'workspace-capture-picker';
    const trigger = button(label, 'action-pill workspace-capture-trigger');
    const options = document.createElement('div');
    options.className = 'workspace-capture-menu';
    options.id = 'workspace-capture-' + pickerIndex;
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', label);
    options.hidden = true;
    trigger.setAttribute('aria-controls', options.id);
    trigger.setAttribute('aria-expanded', 'false');
    let index = 0;
    function decorate(node, i) {
      const [value, name] = choices[i];
      node.textContent = name;
      if (pickerIndex === 0) node.dataset.destination = i;
      else if (value) node.dataset.category = value;
      else delete node.dataset.category;
    }
    function choose(next) {
      index = (next + choices.length) % choices.length;
      decorate(trigger, index);
      trigger.setAttribute('aria-label', label + ': ' + choices[index][1]);
      for (const [i, option] of [...options.children].entries()) option.setAttribute('aria-pressed', String(i === index));
      api.previewCapture();
    }
    function close() {
      options.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    }
    for (const [i, [, name]] of choices.entries()) {
      const option = button(name, 'action-pill');
      decorate(option, i);
      option.setAttribute('aria-pressed', String(i === index));
      option.addEventListener('click', () => { choose(i); close(); trigger.focus(); });
      options.append(option);
    }
    decorate(trigger, index);
    trigger.setAttribute('aria-label', label + ': ' + choices[index][1]);
    trigger.addEventListener('click', () => {
      if (!options.hidden) { close(); return; }
      options.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      options.children[index].focus();
    });
    picker.addEventListener('focusout', event => { if (!picker.contains(event.relatedTarget)) close(); });
    picker.addEventListener('keydown', event => {
      if (options.hidden || !['ArrowDown','ArrowUp','Escape'].includes(event.key)) return;
      event.stopPropagation();
      event.preventDefault();
      if (event.key === 'Escape') { close(); trigger.focus(); return; }
      const active = [...options.children].indexOf(document.activeElement);
      options.children[(active + choices.length + (event.key === 'ArrowUp' ? -1 : 1)) % choices.length].focus();
    });
    if (pickerIndex === 0) {
      trigger.title = 'Scroll to change destination';
      trigger.addEventListener('wheel', event => {
        if (event.ctrlKey || event.metaKey || !event.deltaY) return;
        event.preventDefault();
        choose(index + Math.sign(event.deltaY));
      }, { passive: false });
    }
    picker.append(trigger, options);
    captureControls.append(picker);
    return { get value() { return choices[index][0]; }, reset: () => { choose(0); close(); } };
  });
  const captureForm = api.quickAdd.form;
  captureForm.insertBefore(captureControls, captureForm.querySelector('[type="submit"]'));
  const captureWrap = captureForm.parentElement;
  captureWrap.addEventListener('focusin', () => {
    if (!layoutActive) return;
    captureWrap.classList.add('workspace-capturing');
  });
  captureWrap.addEventListener('focusout', event => {
    if (captureWrap.contains(event.relatedTarget)) return;
    captureWrap.classList.remove('workspace-capturing');
  });
  captureControls.inert = true;
  const help = document.createElement('div');
  help.className = 'workspace-shortcuts';
  const keys = [
    ['W / S · ↑ / ↓ · J / K', 'Previous or next task'], ['A / D · 1–3', 'Move between columns'],
    ['← / X', 'Finish or reopen'], ['→', 'Schedule beside the task'], ['Shift + →', 'Move to Tomorrow'],
    ['N / Shift + N', 'Quick Add / new task editor'], ['Shift + Enter in Quick Add', 'Add and keep typing'],
    ['E / Enter', 'Edit task'], ['C / P', 'Category / priority'],
    ['M', 'Schedule or move to Today'], ['Space / Shift + Space', 'Select / select range'],
    ['Ctrl / ⌘ + click', 'Toggle selection'], ['Shift + click', 'Select range'],
    ['Shift + ↑ / ↓', 'Reorder Today'], ['F / Shift + F', 'Focus / reset category filter'],
    ['/', 'Search all columns'], ['.', 'Repeat the last task action'], ['Delete / Shift + D', 'Delete'],
    ['Ctrl / ⌘ + Z · U', 'Undo while available'], ['Shift + S', 'Sync'], ['Esc', 'Cancel'],
    ['Right-click / Shift + F10', 'Task action menu'], ['Wheel / Shift + wheel', 'Adjust the ruler by days / weeks'],
    ['Digits, then Enter', 'Schedule that many days from today'],
  ];
  const keyList = document.createElement('dl');
  for (const [binding, description] of keys) {
    const key = document.createElement('dt');
    const note = document.createElement('dd');
    const kbd = document.createElement('kbd');
    kbd.textContent = binding;
    key.append(kbd);
    note.textContent = description;
    keyList.append(key, note);
  }
  help.append(keyList);
  document.getElementById('shortcutList').append(help);

  const menu = document.createElement('div');
  const menuShade = document.createElement('div');
  menuShade.id = 'workspaceMarkingShade';
  menuShade.setAttribute('aria-hidden', 'true');
  menuShade.hidden = true;
  menu.id = 'workspaceMarkingMenu';
  menu.setAttribute('role', 'group');
  menu.setAttribute('aria-label', 'Task actions');
  menu.hidden = true;
  document.body.append(menuShade, menu);

  let category = '';
  try { category = localStorage.getItem('kw_desktop_category') || ''; } catch {}
  if (!Object.hasOwn(api.categoryLabels, category)) category = '';
  const panes = new Map();
  let rows = new Map();
  const rowVersions = new WeakMap();
  let lastSignature;
  let activeColumn = 'today';
  let focusedId;
  let hoveredId;
  let paintedTarget;
  let paintedHover;
  let keyboardTarget = false;
  let selectionAnchor;
  const selected = new Set();
  let drag;
  let marking;
  let menuTask;
  let menuBranch;
  let inline;
  let lastAction;
  let landingId;
  let layoutActive = false;
  const settlingGhosts = new Set();
  let compact = false;
  let completedCollapsed = false;
  try {
    compact = localStorage.getItem('kw_desktop_density') === 'compact';
    completedCollapsed = localStorage.getItem('kw_desktop_completed') === 'collapsed';
  } catch {}

  const dropShelf = document.createElement('div');
  dropShelf.className = 'workspace-drop-dates';
  dropShelf.setAttribute('aria-hidden', 'true');
  dropShelf.hidden = true;
  let completedToggle;

  for (const [key, title] of columns) {
    const pane = document.createElement('section');
    pane.className = 'workspace-column';
    pane.dataset.column = key;
    pane.dataset.destination = key === 'finished' ? 'complete' : '0';
    pane.setAttribute('aria-labelledby', 'workspace-' + key);
    const heading = document.createElement('header');
    heading.innerHTML = `<h2 id="workspace-${key}" tabindex="-1">${title}</h2><p></p>`;
    const list = document.createElement('div');
    list.className = 'workspace-list';
    list.tabIndex = -1;
    const dropPrompt = document.createElement('div');
    dropPrompt.className = 'workspace-drop-prompt';
    dropPrompt.setAttribute('aria-hidden', 'true');
    dropPrompt.innerHTML = `<span><svg viewBox="0 0 24 24">${icons[key === 'finished' ? 'finish' : 'today']}</svg></span><strong></strong>`;
    pane.append(heading, list, dropPrompt);
    board.append(pane);
    panes.set(key, { pane, heading, list });
    if (key === 'upcoming') heading.after(dropShelf);
    if (key === 'finished') {
      completedToggle = button('Collapse Completed', 'workspace-collapse', 'sidebar');
      completedToggle.setAttribute('aria-controls', 'workspace-completed-list');
      list.id = 'workspace-completed-list';
      heading.append(completedToggle);
      completedToggle.addEventListener('click', () => setCompletedCollapsed(!completedCollapsed));
      setCompletedCollapsed(completedCollapsed);
    }
  }

  function setCompletedCollapsed(collapsed) {
    completedCollapsed = collapsed;
    board.classList.toggle('workspace-completed-collapsed', collapsed);
    panes.get('finished').list.hidden = collapsed;
    const label = collapsed ? 'Expand Completed' : 'Collapse Completed';
    completedToggle.setAttribute('aria-label', label);
    completedToggle.title = label;
    completedToggle.setAttribute('aria-expanded', String(!collapsed));
    if (collapsed) {
      for (const row of paneRows('finished')) selected.delete(row.dataset.taskId);
      if (columnOf(rows.get(focusedId)) === 'finished') focusedId = null;
      if (columnOf(rows.get(hoveredId)) === 'finished') hoveredId = null;
      paintSelection();
      paintTarget();
    }
    try { localStorage.setItem('kw_desktop_completed', collapsed ? 'collapsed' : 'expanded'); } catch {}
  }

  function filterBy(key) {
    category = key;
    try { localStorage.setItem('kw_desktop_category', key); } catch {}
    for (const item of categories.children) item.setAttribute('aria-pressed', item.dataset.key === key);
    api.render();
  }

  for (const [key, label] of [['', 'All tasks'], ...Object.entries(api.categoryLabels)]) {
    const item = button(label, 'workspace-filter');
    item.dataset.key = key;
    item.setAttribute('aria-pressed', key === category);
    item.addEventListener('click', () => filterBy(key));
    categories.append(item);
  }

  function closeActions(restore = false) {
    if (actions.hidden) return false;
    actions.hidden = true;
    tools.setAttribute('aria-expanded', 'false');
    if (restore) tools.focus();
    return true;
  }

  for (const [label, action] of [
    ['Sync now', api.sync], ['Settings', api.settings], ['Keyboard shortcuts', api.shortcuts],
    ...(document.fullscreenEnabled ? [['Toggle full screen', () => {
      const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
      change.catch(() => api.toast('Full screen is unavailable in this window'));
    }]] : []),
  ]) {
    const item = button(label, '');
    item.addEventListener('click', () => { closeActions(true); action(); });
    actions.append(item);
  }
  const densityButton = button('Compact rows', '');
  densityButton.setAttribute('aria-pressed', String(compact));
  board.classList.toggle('workspace-compact', compact);
  densityButton.addEventListener('click', () => {
    compact = !compact;
    densityButton.setAttribute('aria-pressed', String(compact));
    board.classList.toggle('workspace-compact', compact);
    try { localStorage.setItem('kw_desktop_density', compact ? 'compact' : 'comfortable'); } catch {}
    closeActions(true);
  });
  actions.append(densityButton);
  tools.addEventListener('click', () => {
    if (closeActions()) return;
    actions.hidden = false;
    tools.setAttribute('aria-expanded', 'true');
    actions.firstElementChild.focus();
  });

  function paintTarget() {
    const target = rows.get(keyboardTarget ? focusedId : hoveredId || focusedId);
    const hover = rows.get(hoveredId);
    if (paintedTarget !== target) {
      paintedTarget?.classList.remove('is-target');
      target?.classList.add('is-target');
      paintedTarget = target;
    }
    if (paintedHover !== hover) {
      paintedHover?.classList.remove('is-hovered');
      hover?.classList.add('is-hovered');
      paintedHover = hover;
    }
  }

  function paintSelection() {
    for (const row of rows.values()) {
      const active = selected.has(row.dataset.taskId);
      row.classList.toggle('is-selected', active);
      row.querySelector('.workspace-select').setAttribute('aria-pressed', String(active));
    }
  }

  function columnOf(row) { return row?.closest('[data-column]')?.dataset.column; }
  function paneRows(view) { return [...panes.get(view).list.querySelectorAll('.task-wrap')]; }
  function focus(id) {
    const row = rows.get(id);
    if (!row) return false;
    focusedId = id;
    keyboardTarget = true;
    activeColumn = columnOf(row);
    hoveredId = null;
    row.querySelector('.task-title-button').focus({ preventScroll: true });
    row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    paintTarget();
    return true;
  }
  function focusColumn(key) {
    activeColumn = key;
    if (key === 'finished' && completedCollapsed) setCompletedCollapsed(false);
    if (!focus(paneRows(key)[0]?.dataset.taskId)) {
      focusedId = hoveredId = null;
      panes.get(key).heading.querySelector('h2').focus({ preventScroll: true });
      paintTarget();
    }
  }

  function select(id, range = false) {
    const row = rows.get(id);
    if (!row) return;
    if (range && rows.has(selectionAnchor) && columnOf(rows.get(selectionAnchor)) === columnOf(row)) {
      const ids = paneRows(columnOf(row)).map(item => item.dataset.taskId);
      const a = ids.indexOf(selectionAnchor);
      const b = ids.indexOf(id);
      for (const key of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) selected.add(key);
    } else {
      if (!selected.delete(id)) selected.add(id);
      selectionAnchor = id;
    }
    focus(id);
    paintSelection();
  }

  function actionIds(id) { return selected.has(id) ? [...selected] : [id]; }
  function perform(ids, action, value) {
    const today = api.today();
    const eligible = ids.filter(id => {
      const task = api.getTask(id);
      if (!task) return false;
      if (action === 'finish') return !task.done;
      if (action === 'restore') return task.done;
      if (action === 'today') return api.taskView(task, today) !== 'today';
      if (action === 'schedule' || action === 'someday') {
        return task.done || api.scheduleDestination(task) !== (value || 'someday');
      }
      return true;
    });
    if (!eligible.length) return false;
    if (action !== 'category') selected.clear();
    const changed = api.perform(eligible, action, value);
    if (changed && action !== 'delete') lastAction = { action, value };
    return changed;
  }

  function buildRow(task, today, tomorrow, view) {
    const wrap = api.makeRow(task, today, tomorrow, view);
    const row = wrap.querySelector('.task');
    const controls = document.createElement('div');
    controls.className = 'workspace-row-actions';
    const choose = button('Select task', 'workspace-select', 'finish');
    choose.setAttribute('aria-pressed', 'false');
    choose.addEventListener('click', event => select(task.id, event.shiftKey));
    const finish = button(view === 'today' ? 'Finish' : 'Move to Today', 'workspace-task-action finish',
      view === 'today' ? 'finish' : 'today');
    finish.dataset.destination = view === 'today' ? 'complete' : '0';
    finish.addEventListener('click', () => perform(actionIds(task.id), view === 'today' ? 'finish' : 'today'));
    const schedule = button('Schedule', 'workspace-task-action schedule', 'schedule');
    schedule.dataset.destination = '0';
    finish.title = view === 'today' ? 'Finish (X or ←)' : 'Move to Today (M)';
    schedule.title = 'Schedule (→)';
    schedule.addEventListener('click', () => api.schedule(task.id, actionIds(task.id)));
    const more = button('Task actions', 'workspace-task-action', 'more');
    more.title = 'Task actions (right-click or Shift+F10)';
    more.addEventListener('click', () => {
      const bounds = more.getBoundingClientRect();
      openMenu(task.id, bounds.left + bounds.width / 2, bounds.bottom);
      menu.querySelector('button').focus({ preventScroll: true });
    });
    controls.append(choose, finish, schedule, more);
    row.append(controls);
    return wrap;
  }

  function group(view, key, label) {
    const node = document.createElement('section');
    node.className = 'section workspace-group';
    if (view === 'upcoming' && (key === 'someday' || (/^\d{4}-\d{2}-\d{2}$/.test(key) && key >= api.date(1)))) node.dataset.dropDate = key;
    if (label) {
      const heading = document.createElement('h3');
      heading.textContent = label;
      node.append(heading);
    }
    const list = document.createElement('div');
    node.append(list);
    return { node, list };
  }

  function render(today, tomorrow, query) {
    if (drag) endDrag();
    closeMenu();
    const columnsData = api.tasksForBoard(today, category, query);
    const signature = JSON.stringify([today, category, query, columnsData]);
    if (signature === lastSignature) return;
    lastSignature = signature;
    const oldRows = rows;
    const active = document.activeElement;
    const activeRow = active.closest('.task-wrap');
    const oldColumn = columnOf(activeRow);
    const oldIndex = oldColumn ? paneRows(oldColumn).indexOf(activeRow) : -1;
    const activeControl = ['task-title-button', 'task-cb', 'task-link', 'workspace-select', 'schedule', 'finish']
      .find(name => active.classList.contains(name));
    const panelFocus = inline && panel.contains(active) ? active : null;
    const animate = !document.hidden && !api.reduced.matches && oldRows.size && !query;
    const positions = animate ? new Map([...oldRows].map(([id, row]) => [id, row.getBoundingClientRect()])) : null;
    rows = new Map();

    for (const [view] of columns) {
      const { heading, list } = panes.get(view);
      const tasks = columnsData[view];
      const scroll = list.scrollTop;
      const groups = new Map();
      heading.querySelector('p').textContent = view === 'finished'
        ? `${tasks.filter(task => task.completedAt && api.today(new Date(task.completedAt)) === today).length} finished today`
        : `${tasks.length} ${view === 'today' ? 'remaining' : 'scheduled'}`;
      for (const task of tasks) {
        const date = api.upcomingDate(task);
        const key = view === 'upcoming' ? date || 'someday' : view;
        if (!groups.has(key)) {
          const day = new Date(key + 'T12:00:00');
          const label = view !== 'upcoming' ? '' : key === 'someday' ? 'Someday'
            : key === tomorrow ? 'Tomorrow' : Number.isFinite(day.getTime()) ? dayFormat.format(day) : key;
          groups.set(key, group(view, key, label));
          if (key === tomorrow) groups.get(key).node.classList.add('workspace-tomorrow');
        }
        const version = JSON.stringify([today, view, task]);
        const previous = oldRows.get(task.id);
        const row = previous && rowVersions.get(previous) === version
          ? previous : buildRow(task, today, tomorrow, view);
        rowVersions.set(row, version);
        for (const animation of row.getAnimations()) animation.cancel();
        rows.set(task.id, row);
        groups.get(key).list.append(row);
      }
      const fragments = [...groups.values()].map(item => item.node);
      if (!fragments.length) {
        const empty = document.createElement('p');
        empty.className = 'workspace-empty';
        empty.textContent = query || category ? 'No matching tasks.' : {
          finished: 'Finished tasks appear here.', today: 'Nothing planned for today.', upcoming: 'Nothing scheduled yet.',
        }[view];
        fragments.push(empty);
      }
      list.replaceChildren(...fragments);
      list.scrollTop = scroll;
    }

    if (inline) {
      const row = rows.get(inline.id);
      if (row && api.getTask(inline.id)) {
        row.after(panel);
        panelFocus?.focus({ preventScroll: true });
      } else closeSchedule(false);
    }
    for (const id of selected) if (!rows.has(id)) selected.delete(id);
    if (!rows.has(hoveredId)) hoveredId = null;
    if (!rows.has(focusedId)) focusedId = null;
    paintSelection();
    if (activeRow && !panelFocus) {
      const same = rows.get(activeRow.dataset.taskId);
      // Keep keyboard focus in the source column after moving a task out.
      const replacement = same && columnOf(same) === oldColumn ? same
        : paneRows(oldColumn)[Math.min(oldIndex, paneRows(oldColumn).length - 1)];
      if (replacement) {
        focusedId = replacement.dataset.taskId;
        (replacement.querySelector(activeControl ? '.' + activeControl : '.task-title-button')
          || replacement.querySelector('.task-title-button')).focus({ preventScroll: true });
      } else panes.get(oldColumn).heading.querySelector('h2').focus({ preventScroll: true });
    }
    paintTarget();

    if (positions) for (const [id, row] of rows) {
      const previous = positions.get(id);
      const next = row.getBoundingClientRect();
      if (next.bottom < 0 || next.top > innerHeight) continue;
      if (id === landingId) {
        row.animate([{ opacity: .2 }, { opacity: 1 }], { duration: 170, easing: 'ease-out' });
      } else if (!previous) {
        row.animate([{ opacity: .35, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
          { duration: 170, easing: 'ease-out' });
      } else {
        const dx = previous.x - next.x, dy = previous.y - next.y;
        if (Math.abs(dx) + Math.abs(dy) < 3 || Math.abs(dy) > innerHeight) continue;
        row.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
          { duration: 230, easing: 'cubic-bezier(.2,.8,.25,1)' });
      }
    }
  }

  function showSchedule(id, ids = [id]) {
    const row = rows.get(id);
    if (!row) return false;
    closeMenu();
    closeSchedule(false);
    inline = { id, ids };
    row.after(panel);
    panel.classList.add('workspace-inline', 'open');
    panel.removeAttribute('aria-modal');
    panel.inert = false;
    if (!api.reduced.matches) {
      panel.animate([{ opacity: 0, transform: 'translateY(-5px)' }, { opacity: 1, transform: 'none' }],
        { duration: 150, easing: 'ease-out' });
    }
    const ruler = panel.querySelector('[role="slider"]');
    ruler.focus({ preventScroll: true });
    panel.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function closeSchedule(restore = true) {
    if (!inline) return null;
    const editing = inline;
    inline = null;
    panel.classList.remove('workspace-inline', 'open');
    for (const animation of panel.getAnimations()) animation.cancel();
    panel.setAttribute('aria-modal', 'true');
    panel.inert = true;
    panelHome.insertBefore(panel, nextPanel);
    if (restore) focus(editing.id);
    return editing;
  }

  function finishSchedule(date) {
    if (!inline) return false;
    const ids = inline.ids;
    const action = date ? 'schedule' : 'someday';
    if (!ids.some(id => {
      const task = api.getTask(id);
      return task && (task.done || api.scheduleDestination(task) !== (date || 'someday'));
    })) return true;
    closeSchedule();
    perform(ids, action, date);
    return true;
  }

  function menuItem(label, icon, run, direction, children) {
    const item = button(label, 'workspace-mark', icon);
    if (icon) {
      const glyph = document.createElement('span');
      glyph.className = 'row-gesture-icon';
      glyph.append(item.firstElementChild);
      const caption = document.createElement('span');
      caption.className = 'workspace-mark-label';
      caption.textContent = label;
      item.append(glyph, caption);
    }
    if (direction) item.dataset.direction = direction;
    if (children) {
      item.setAttribute('aria-expanded', 'false');
      item.addEventListener('pointerenter', () => showBranch(item, children));
      item.addEventListener('focus', () => showBranch(item, children));
    }
    item.addEventListener('click', () => {
      closeMenu(true);
      run();
    });
    return item;
  }

  function showBranch(item, choices) {
    if (menuBranch === item) return;
    menuBranch?.setAttribute('aria-expanded', 'false');
    menuBranch = item;
    item.setAttribute('aria-expanded', 'true');
    const branch = menu.querySelector('.workspace-mark-children');
    branch.dataset.branch = item.dataset.direction;
    branch.replaceChildren(...choices.map(([label, run, tone]) => {
      const choice = menuItem(label, null, run);
      if (tone && item.dataset.direction === 'east') {
        choice.dataset.destination = tone;
        choice.classList.add('action-pill');
      }
      if (tone && item.dataset.direction === 'west') choice.dataset.category = tone;
      return choice;
    }));
  }

  function openMenu(id, x, y) {
    const task = api.getTask(id);
    if (!task) return;
    closeActions();
    closeMenu();
    menuTask = id;
    const ids = actionIds(id);
    const scheduleChoices = [
      ['Tomorrow', () => perform(ids, 'schedule', api.date(1)), '1'],
      ['Someday', () => perform(ids, 'someday'), '2'],
      ['Pick a date', () => api.schedule(id, ids), '0'],
    ].filter(([label]) => ids.length > 1 || api.scheduleDestination(task) !== (label === 'Tomorrow' ? api.date(1) : 'someday') || label === 'Pick a date');
    const categoryChoices = [...Object.entries(api.categoryLabels), ['', 'Clear category']]
      .map(([key, label]) => [label, () => perform(ids, 'category', key), key]);
    const branch = document.createElement('div');
    branch.className = 'workspace-mark-children';
    const north = api.taskView(task, api.today()) === 'today'
      ? menuItem('Finish', 'finish', () => perform(ids, 'finish'), 'north')
      : menuItem('Today', 'today', () => perform(ids, 'today'), 'north');
    menu.replaceChildren(north,
      menuItem('Category', 'category', () => api.category(id), 'west', categoryChoices),
      menuItem('Schedule', 'schedule', () => api.schedule(id, ids), 'east', scheduleChoices),
      menuItem('Delete', 'delete', () => perform(ids, 'delete'), 'south'),
      menuItem('Edit', 'edit', () => api.edit(task, true), 'center'), branch);
    menu.style.left = Math.max(210, Math.min(innerWidth - 210, x)) + 'px';
    menu.style.top = Math.max(145, Math.min(innerHeight - 145, y)) + 'px';
    menu.hidden = false;
    menuShade.hidden = false;
  }

  function closeMenu(restore = false) {
    if (menu.hidden) return false;
    menu.hidden = true;
    menuShade.hidden = true;
    menu.replaceChildren();
    menuBranch = null;
    if (restore) focus(menuTask);
    menuTask = null;
    return true;
  }

  function hitMark(event) {
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest('.workspace-mark');
    return menu.contains(target) ? target : null;
  }

  function nearestDrop(x, y) {
    const element = document.elementFromPoint(x, y);
    const pane = element?.closest('.workspace-column');
    if (!pane) return null;
    const view = pane.dataset.column;
    const dateGroup = element.closest('[data-drop-date]');
    const row = view === 'today' && columnOf(drag?.row) === view && !selected.has(drag?.row.dataset.taskId)
      ? element.closest('.task-wrap') : null;
    const bounds = row?.getBoundingClientRect();
    return { view, node: row || dateGroup || pane, date: dateGroup?.dataset.dropDate, row,
      after: bounds && y > bounds.top + bounds.height / 2 };
  }

  function showDropDates() {
    const existing = new Set();
    const monday = (8 - new Date().getDay()) % 7 || 7;
    dropShelf.replaceChildren();
    for (const [date, label] of [[api.date(1), 'Tomorrow'], [api.date(monday), 'Next Monday'],
      [api.date(7), '+1 week'], ['someday', 'Someday']]) {
      if (existing.has(date)) continue;
      existing.add(date);
      const zone = document.createElement('span');
      zone.dataset.dropDate = date;
      zone.dataset.destination = date === api.date(1) ? '1' : date === 'someday' ? '2' : '0';
      const icon = zone.dataset.destination === '1' ? 'tomorrow' : date === 'someday' ? 'someday' : 'schedule';
      zone.innerHTML = `<svg class="destination-icon" viewBox="0 0 24 24" aria-hidden="true">${icons[icon]}</svg>`;
      zone.append(label);
      dropShelf.append(zone);
    }
    dropShelf.hidden = !dropShelf.childElementCount;
  }

  function setDrop(target) {
    if (drag.target?.node === target?.node && drag.target?.after === target?.after) return;
    drag.target?.node.classList.remove('is-drop-target', 'drop-before', 'drop-after');
    const oldPane = drag.target && panes.get(drag.target.view).pane;
    if (oldPane && oldPane !== (target && panes.get(target.view).pane)) delete oldPane.dataset.dropActive;
    drag.target = target;
    target?.node.classList.add(target.row ? target.after ? 'drop-after' : 'drop-before' : 'is-drop-target');
    if (!target) return;
    const { pane, heading } = panes.get(target.view);
    if (target.row && target.view === 'today') { delete pane.dataset.dropActive; return; }
    pane.dataset.dropActive = '';
    const label = target.date ? target.node.textContent.trim() : '';
    const message = target.view === 'finished' ? 'Release to complete' : target.view === 'today' ? 'Release to move to Today'
      : target.date ? 'Release to schedule' : 'Choose a destination or release to pick a date';
    pane.querySelector('.workspace-drop-prompt strong').textContent = message;
    if (target.view === 'upcoming') {
      heading.dataset.dropMessage = target.date
        ? 'Release for ' + (target.node.querySelector('h3')?.textContent || label) : message;
    }
  }

  function startDrag(event, row) {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey
      || event.target.closest('.workspace-row-actions, .task-cb, a')) return;
    const rect = row.getBoundingClientRect();
    drag = { id: event.pointerId, row, x: event.clientX, y: event.clientY, rect };
  }

  function releaseGhost(ghost, from, destination) {
    if (!destination || api.reduced.matches) { ghost.remove(); return; }
    const rect = destination.getBoundingClientRect();
    if (!rect.width || rect.bottom < 0 || rect.top > innerHeight) { ghost.remove(); return; }
    settlingGhosts.add(ghost);
    const animation = ghost.animate([
      { transform: from, opacity: 1 },
      { transform: `translate(${rect.left - parseFloat(ghost.style.left)}px, ${rect.top - parseFloat(ghost.style.top)}px) scale(.94)`, opacity: 0 },
    ], { duration: 200, easing: 'cubic-bezier(.2,.8,.25,1)', fill: 'forwards' });
    animation.onfinish = () => { settlingGhosts.delete(ghost); ghost.remove(); };
  }

  function endDrag() {
    if (!drag) return;
    const previous = drag;
    drag = null;
    previous.target?.node.classList.remove('is-drop-target', 'drop-before', 'drop-after');
    for (const { pane, heading } of panes.values()) {
      delete pane.dataset.dropActive;
      delete heading.dataset.dropMessage;
    }
    previous.row.classList.remove('is-drag-source');
    previous.ghost?.remove();
    board.classList.remove('workspace-dragging');
    dropShelf.hidden = true;
    if (board.hasPointerCapture(previous.id)) board.releasePointerCapture(previous.id);
  }

  let suppressClick = false;
  board.addEventListener('pointerdown', event => {
    suppressClick = false;
    if (event.pointerType !== 'mouse') return;
    const row = event.target.closest('.task-wrap');
    if (!row) return;
    keyboardTarget = false;
    hoveredId = row.dataset.taskId;
    paintTarget();
    if (event.button === 2) {
      marking = { id: event.pointerId, x: event.clientX, y: event.clientY, task: row.dataset.taskId };
      openMenu(marking.task, marking.x, marking.y);
      board.setPointerCapture(event.pointerId);
    } else startDrag(event, row);
  });

  document.addEventListener('pointermove', event => {
    if (marking?.id === event.pointerId) {
      const hit = hitMark(event);
      const previous = menu.querySelector('.is-marked');
      if (previous !== hit) {
        previous?.classList.remove('is-marked');
        hit?.classList.add('is-marked');
        if (hit?.hasAttribute('aria-expanded')) hit.dispatchEvent(new PointerEvent('pointerenter'));
      }
    }
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.ghost) {
      if (Math.hypot(dx, dy) < 7) return;
      closeSchedule(false);
      board.setPointerCapture(event.pointerId);
      const ghost = drag.row.querySelector('.task').cloneNode(true);
      ghost.className = 'task workspace-ghost';
      ghost.setAttribute('aria-hidden', 'true');
      ghost.inert = true;
      ghost.querySelector('.workspace-row-actions')?.remove();
      const width = Math.min(300, drag.rect.width);
      const anchor = (drag.x - drag.rect.left) / drag.rect.width;
      Object.assign(ghost.style, { left: (drag.x - anchor * width) + 'px', top: drag.rect.top + 'px', width: width + 'px' });
      const count = actionIds(drag.row.dataset.taskId).length;
      if (count > 1) ghost.dataset.count = count;
      document.body.append(ghost);
      drag.ghost = ghost;
      drag.row.classList.add('is-drag-source');
      board.classList.add('workspace-dragging');
      showDropDates();
    }
    drag.ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(${api.reduced.matches ? 0 : Math.max(-4, Math.min(4, dx / 52))}deg)`;
    setDrop(nearestDrop(event.clientX, event.clientY));
    const list = drag.target?.node.closest('.workspace-column')?.querySelector('.workspace-list');
    if (!list) return;
    const rect = list.getBoundingClientRect();
    if (event.clientY > rect.bottom - 28) list.scrollTop += 14;
    if (event.clientY < rect.top + 28 && event.clientY >= rect.top) list.scrollTop -= 14;
  });

  function releasePointer(event) {
    if (marking?.id === event.pointerId) {
      const { x, y } = marking;
      marking = null;
      if (event.type !== 'pointerup') closeMenu();
      else if (Math.hypot(event.clientX - x, event.clientY - y) > 16) hitMark(event)?.click();
    }
    if (drag?.id !== event.pointerId) return;
    const { row, ghost } = drag;
    if (!ghost) { endDrag(); return; }
    const from = ghost.style.transform;
    const id = row.dataset.taskId;
    const ids = actionIds(id);
    const target = event.type === 'pointerup' ? nearestDrop(event.clientX, event.clientY) : null;
    endDrag();
    suppressClick = true;
    document.body.append(ghost);
    landingId = id;
    if (target?.view === 'upcoming' && !target.date) {
      api.schedule(id, ids);
    } else if (target?.view === 'finished') perform(ids, 'finish');
    else if (target?.row) api.reorder(id, target.row.dataset.taskId, target.after, paneRows('today'));
    else if (target?.view === 'today') perform(ids, 'today');
    else if (target?.date) perform(ids, target.date === 'someday' ? 'someday' : 'schedule', target.date === 'someday' ? undefined : target.date);
    releaseGhost(ghost, from, rows.get(id));
    landingId = null;
  }
  document.addEventListener('pointerup', releasePointer);
  document.addEventListener('pointercancel', releasePointer);
  board.addEventListener('lostpointercapture', event => {
    if (drag?.id === event.pointerId || marking?.id === event.pointerId) releasePointer(event);
  });
  board.addEventListener('contextmenu', event => {
    const row = event.target.closest('.task-wrap');
    if (!row || event.target.closest('a, input') || !layoutActive) return;
    event.preventDefault();
  });
  board.addEventListener('click', event => {
    if (suppressClick) { suppressClick = false; return; }
    const row = event.target.closest('.task-wrap');
    if (!row || event.target.closest('.workspace-row-actions, a')) return;
    const id = row.dataset.taskId;
    const task = api.getTask(id);
    if (!task) return;
    if (event.ctrlKey || event.metaKey || event.shiftKey) { select(id, event.shiftKey); return; }
    if (event.target.closest('.task-cb')) perform(actionIds(id), task.done ? 'restore' : 'finish');
    else api.edit(task, event.detail === 0);
  });

  board.addEventListener('pointermove', event => {
    if (drag?.ghost || marking || !menu.hidden) return;
    const id = event.target.closest('.task-wrap')?.dataset.taskId;
    if (hoveredId !== id) { hoveredId = id; paintTarget(); }
  });
  board.addEventListener('pointerleave', () => { hoveredId = null; paintTarget(); });
  board.addEventListener('focusin', event => {
    const row = event.target.closest('.task-wrap');
    if (!row) return;
    focusedId = row.dataset.taskId;
    activeColumn = columnOf(row);
    paintTarget();
  });
  document.addEventListener('pointerdown', event => {
    if (event.target.closest('#workspaceActionMenu, #workspaceActions') === null) closeActions();
    if (!menu.contains(event.target) && !(event.button === 2 && board.contains(event.target))) closeMenu();
  }, true);
  window.addEventListener('blur', () => {
    if (!layoutActive) return;
    board.classList.add('workspace-inactive');
    hoveredId = null;
    closeMenu();
    closeActions();
    endDrag();
  });
  window.addEventListener('focus', () => board.classList.remove('workspace-inactive'));

  function handleKey(event) {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const target = event.target;
    const input = target.closest('input, textarea, select, [contenteditable="true"]');
    const command = event.ctrlKey || event.metaKey;
    function take(action) { event.preventDefault(); action(); return true; }

    if (key === 'Escape') {
      if (drag?.ghost) return take(endDrag);
      if (closeMenu(true) || closeActions(true) || closeSchedule()) return take(() => {});
      if (target === api.search) return take(() => { api.clearSearch(); focusColumn(activeColumn); });
      if (captureForm.contains(target)) return take(() => focusColumn(activeColumn));
      if (selected.size) return take(() => { selected.clear(); paintSelection(); });
      return false;
    }
    if (inline && panel.contains(target)) return true;
    if (!menu.hidden) {
      const direction = { ArrowUp: 'north', ArrowDown: 'south', ArrowLeft: 'west', ArrowRight: 'east' }[key];
      if (direction) return take(() => {
        const next = menu.querySelector(`[data-direction="${direction}"]`);
        if (next === target) menu.querySelector('.workspace-mark-children button')?.focus();
        else next.focus();
      });
      return true;
    }
    if (!actions.hidden && actions.contains(target)) return true;
    if (categories.contains(target)) {
      if (['ArrowLeft', 'ArrowRight'].includes(key)) {
        const items = [...categories.children];
        const index = items.indexOf(target) + (key === 'ArrowLeft' ? -1 : 1);
        return take(() => items[(index + items.length) % items.length].focus());
      }
      if (key === ' ' || key === 'Enter') return true;
    }
    if (target === api.search && ['Enter', 'ArrowDown'].includes(key)) {
      return take(() => focus((paneRows(activeColumn)[0] || rows.values().next().value)?.dataset.taskId));
    }
    if (input || event.altKey) return false;
    if (command && !event.shiftKey && key === 'z') return take(api.undo);
    if (command && !/^[123]$/.test(key)) return false;
    if (!api.shortcutsEnabled()) return false;
    if (/^[123]$/.test(key)) return take(() => focusColumn(columns[Number(key) - 1][0]));
    if (['a', 'd'].includes(key) && !event.shiftKey) {
      const index = columns.findIndex(([view]) => view === activeColumn);
      return take(() => focusColumn(columns[Math.max(0, Math.min(2, index + (key === 'a' ? -1 : 1)))][0]));
    }
    if (['w', 's', 'j', 'k', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key) && !event.shiftKey) {
      const row = rows.get(keyboardTarget ? focusedId : hoveredId || focusedId);
      const list = paneRows(columnOf(row) || activeColumn);
      const direction = ['w', 'k', 'ArrowUp'].includes(key) ? -1 : 1;
      const next = key === 'Home' ? list[0] : key === 'End' ? list.at(-1)
        : list[Math.max(0, Math.min(list.length - 1, list.indexOf(row) + direction))];
      return take(() => focus(next?.dataset.taskId));
    }
    if (key === '/') return take(() => api.search.focus());
    if (key === 'f') return take(() => event.shiftKey ? filterBy('') : categories.querySelector('[aria-pressed="true"]').focus());
    if (key === 'n') return take(() => event.shiftKey ? api.edit() : api.quickAdd.focus());
    if (event.shiftKey && key === 's') return take(api.sync);
    if (key === '?') return take(api.shortcuts);
    if (key === 'u') return take(api.undo);
    const id = keyboardTarget ? focusedId : hoveredId || focusedId;
    const task = api.getTask(id);
    if (!task || !rows.has(id) || event.repeat) return false;
    const ids = actionIds(id);
    if (event.shiftKey && ['ArrowUp', 'ArrowDown'].includes(key) && columnOf(rows.get(id)) === 'today') {
      const list = paneRows('today');
      const after = key === 'ArrowDown';
      const neighbor = list[list.indexOf(rows.get(id)) + (after ? 1 : -1)];
      return take(() => { if (neighbor) { api.reorder(id, neighbor.dataset.taskId, after, list); focus(id); } });
    }
    if (key === ' ' && (!target.closest('button') || target.matches('.task-title-button'))) return take(() => select(id, event.shiftKey));
    if (key === 'e') return take(() => api.edit(task, true));
    if (key === 'ContextMenu' || (key === 'F10' && event.shiftKey)) return take(() => rows.get(id).querySelector('[aria-label="Task actions"]').click());
    if (key === 'c') return take(() => api.category(id));
    if (key === 'p') return take(() => api.priority(task));
    if (key === 'x' || key === 'ArrowLeft') return take(() => perform(ids, task.done ? 'restore' : 'finish'));
    if (key === 'm') return take(() => api.taskView(task, api.today()) === 'today' ? api.schedule(id, ids) : perform(ids, 'today'));
    if (key === 'ArrowRight') return take(() => event.shiftKey ? perform(ids, 'schedule', api.date(1)) : api.schedule(id, ids));
    if (key === 'Delete' || (event.shiftKey && key === 'd')) return take(() => perform(ids, 'delete'));
    if (key === '.' && lastAction) return take(() => {
      if (lastAction.action === 'schedule' && lastAction.value < api.date(1)) {
        api.schedule(id, ids);
      } else perform(ids, lastAction.action, lastAction.value);
    });
    return false;
  }

  function setActive(active) {
    layoutActive = active;
    captureControls.inert = !active;
    captureForm.noValidate = active;
    board.hidden = !active;
    lastSignature = null;
    if (active) return;
    closeActions();
    closeMenu();
    closeSchedule(false);
    endDrag();
    for (const ghost of settlingGhosts) ghost.remove();
    settlingGhosts.clear();
    marking = null;
    rows.clear();
    selected.clear();
    focusedId = hoveredId = null;
    keyboardTarget = false;
    paintTarget();
  }

  return {
    render, setActive, handleKey, showSchedule, closeSchedule, finishSchedule,
    captureOptions: () => ({ schedule: captureDestination.value === 'tomorrow' ? api.date(1) : captureDestination.value,
      category: captureCategory.value }),
    resetCapture: () => { captureDestination.reset(); captureCategory.reset(); },
    chooseCategory: (id, key) => perform(actionIds(id), 'category', key),
  };
}
