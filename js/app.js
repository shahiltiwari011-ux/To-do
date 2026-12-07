(function () {
  'use strict';

  const {
    STORAGE_KEY,
    THEME_STORAGE_KEY,
    PALETTE_STORAGE_KEY,
    createStore,
    getVisibleTasks,
    getCounts,
    getDueStatus,
    getLocalTodayIso,
    loadTheme,
    saveTheme,
    loadPalette,
    savePalette,
  } = window.TodoStore;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const PRIORITY_LABELS = {
    high: 'High',
    medium: 'Medium',
    low: 'Low',
  };
  const PALETTE_LABELS = {
    classic: 'Classic Indigo',
    matcha: 'Matcha Sage',
    sunset: 'Sunset Coral',
    lavender: 'Lavender Mist',
  };

  const elements = {
    root: document.documentElement,
    paletteControls: document.getElementById('palette-controls'),
    themeToggle: document.getElementById('theme-toggle'),
    bentoTotal: document.getElementById('bento-total'),
    bentoActive: document.getElementById('bento-active'),
    bentoCompleted: document.getElementById('bento-completed'),
    progressLabel: document.getElementById('progress-label'),
    progressPercent: document.getElementById('progress-percent'),
    progressTrack: document.getElementById('progress-bar-track'),
    progressFill: document.getElementById('progress-fill'),
    form: document.getElementById('todo-form'),
    todoInput: document.getElementById('todo-input'),
    todoPriority: document.getElementById('todo-priority'),
    todoDueDate: document.getElementById('todo-due-date'),
    formError: document.getElementById('form-error'),
    filterControls: document.getElementById('filter-controls'),
    countAll: document.getElementById('count-all'),
    countActive: document.getElementById('count-active'),
    countCompleted: document.getElementById('count-completed'),
    searchInput: document.getElementById('search-input'),
    sortSelect: document.getElementById('sort-select'),
    taskList: document.getElementById('task-list'),
    emptyState: document.getElementById('empty-state'),
    emptyTitle: document.getElementById('empty-title'),
    emptyDescription: document.getElementById('empty-description'),
    resetFiltersBtn: document.getElementById('reset-filters-btn'),
    workspaceFooter: document.getElementById('workspace-footer'),
    itemsLeft: document.getElementById('items-left'),
    footerActions: document.getElementById('footer-actions'),
    toggleAllBtn: document.getElementById('toggle-all-btn'),
    clearCompletedBtn: document.getElementById('clear-completed-btn'),
    toast: document.getElementById('toast'),
    toastMessage: document.getElementById('toast-message'),
    toastUndoBtn: document.getElementById('toast-undo-btn'),
    srAnnouncer: document.getElementById('sr-announcer'),
  };

  const store = createStore();
  let toastTimeoutId = null;

  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    elements.root.setAttribute('data-theme', resolved);
    elements.themeToggle.setAttribute(
      'aria-label',
      resolved === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
    );
  }

  function applyPalette(palette) {
    const resolved = PALETTE_LABELS[palette] ? palette : 'classic';
    elements.root.setAttribute('data-palette', resolved);
    const swatches = elements.paletteControls.querySelectorAll('[data-palette]');
    for (const swatch of swatches) {
      const isSelected = swatch.dataset.palette === resolved;
      swatch.classList.toggle('is-active', isSelected);
      swatch.setAttribute('aria-pressed', String(isSelected));
    }
  }

  function announce(message) {
    if (!message) {
      return;
    }
    elements.srAnnouncer.textContent = '';
    window.requestAnimationFrame(() => {
      elements.srAnnouncer.textContent = message;
    });
  }

  function hideToast() {
    if (toastTimeoutId !== null) {
      window.clearTimeout(toastTimeoutId);
      toastTimeoutId = null;
    }
    elements.toast.hidden = true;
  }

  function showUndoToast(message) {
    hideToast();
    elements.toastMessage.textContent = message;
    elements.toast.hidden = false;
    toastTimeoutId = window.setTimeout(() => {
      elements.toast.hidden = true;
      toastTimeoutId = null;
    }, 5000);
  }

  function createSvgIcon(pathDataList, strokeWidth) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', String(strokeWidth || 2));
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    for (const d of pathDataList) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    return svg;
  }

  function formatDueDate(dueDate, status) {
    if (!dueDate) {
      return '';
    }
    const [year, month, day] = dueDate.split('-').map(Number);
    const localDate = new Date(year, month - 1, day);
    const shortLabel = localDate.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });

    if (status === 'today') {
      return 'Due today';
    }
    if (status === 'overdue') {
      return `Overdue · ${shortLabel}`;
    }
    return `Due ${shortLabel}`;
  }

  function createPrioritySelect(selectedPriority) {
    const select = document.createElement('select');
    select.className = 'option-select edit-priority';
    select.name = 'priority';
    select.setAttribute('aria-label', 'Edit priority');

    for (const value of ['low', 'medium', 'high']) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = `${PRIORITY_LABELS[value]} priority`;
      if (value === selectedPriority) {
        option.selected = true;
      }
      select.appendChild(option);
    }
    return select;
  }

  function createEditTaskRow(task) {
    const li = document.createElement('li');
    li.className = `task-item priority-${task.priority} is-editing`;
    li.dataset.taskId = task.id;

    const form = document.createElement('form');
    form.className = 'edit-form';
    form.noValidate = true;

    const input = document.createElement('input');
    input.type = 'text';
    input.name = 'title';
    input.className = 'edit-input';
    input.value = task.title;
    input.maxLength = 160;
    input.required = true;
    input.setAttribute('aria-label', 'Edit task title');

    const controlsRow = document.createElement('div');
    controlsRow.className = 'edit-controls-row';

    const metaInputs = document.createElement('div');
    metaInputs.className = 'edit-meta-inputs';

    const prioritySelect = createPrioritySelect(task.priority);

    const dueInput = document.createElement('input');
    dueInput.type = 'date';
    dueInput.name = 'dueDate';
    dueInput.className = 'option-date edit-due-date';
    dueInput.value = task.dueDate || '';
    dueInput.setAttribute('aria-label', 'Edit due date');

    metaInputs.append(prioritySelect, dueInput);

    const actions = document.createElement('div');
    actions.className = 'edit-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-cancel';
    cancelBtn.dataset.action = 'cancel-edit';
    cancelBtn.textContent = 'Cancel';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn-save';
    saveBtn.textContent = 'Save';

    actions.append(cancelBtn, saveBtn);
    controlsRow.append(metaInputs, actions);

    const editError = document.createElement('p');
    editError.className = 'form-error';
    editError.hidden = true;
    editError.setAttribute('role', 'alert');

    form.append(input, controlsRow, editError);
    li.appendChild(form);
    return li;
  }

  function createReadTaskRow(task, todayIso) {
    const li = document.createElement('li');
    li.className = task.completed
      ? `task-item priority-${task.priority} is-completed`
      : `task-item priority-${task.priority}`;
    li.dataset.taskId = task.id;

    const main = document.createElement('div');
    main.className = 'task-main';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'task-toggle';
    toggleBtn.dataset.action = 'toggle';
    toggleBtn.setAttribute('aria-pressed', String(task.completed));
    toggleBtn.setAttribute(
      'aria-label',
      task.completed
        ? `Mark "${task.title}" as active`
        : `Mark "${task.title}" as completed`
    );
    toggleBtn.appendChild(createSvgIcon(['M20 6L9 17l-5-5'], 2.5));

    const body = document.createElement('div');
    body.className = 'task-body';

    const titleEl = document.createElement('p');
    titleEl.className = 'task-title';
    titleEl.textContent = task.title;
    titleEl.title = 'Double-click to edit';

    const meta = document.createElement('div');
    meta.className = 'task-meta';

    const priorityBadge = document.createElement('span');
    priorityBadge.className = `badge badge-priority-${task.priority}`;
    const priorityDot = document.createElement('span');
    priorityDot.className = 'badge-dot';
    priorityDot.setAttribute('aria-hidden', 'true');
    const priorityText = document.createElement('span');
    priorityText.textContent = PRIORITY_LABELS[task.priority];
    priorityBadge.append(priorityDot, priorityText);
    meta.appendChild(priorityBadge);

    if (task.dueDate) {
      const dueStatus = task.completed ? 'upcoming' : getDueStatus(task.dueDate, todayIso);
      const dueBadge = document.createElement('span');
      dueBadge.className = 'badge badge-date';
      if (!task.completed && dueStatus === 'overdue') {
        dueBadge.classList.add('is-overdue');
      } else if (!task.completed && dueStatus === 'today') {
        dueBadge.classList.add('is-today');
      }
      dueBadge.textContent = formatDueDate(task.dueDate, dueStatus);
      meta.appendChild(dueBadge);
    }

    body.append(titleEl, meta);
    main.append(toggleBtn, body);

    const actions = document.createElement('div');
    actions.className = 'task-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'action-btn';
    editBtn.dataset.action = 'edit';
    editBtn.setAttribute('aria-label', `Edit "${task.title}"`);
    editBtn.title = 'Edit task';
    editBtn.appendChild(
      createSvgIcon([
        'M12 20h9',
        'M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z',
      ])
    );

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'action-btn action-btn-delete';
    deleteBtn.dataset.action = 'delete';
    deleteBtn.setAttribute('aria-label', `Delete "${task.title}"`);
    deleteBtn.title = 'Delete task';
    deleteBtn.appendChild(
      createSvgIcon([
        'M3 6h18',
        'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6',
        'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2',
      ])
    );

    actions.append(editBtn, deleteBtn);
    li.append(main, actions);
    return li;
  }

  function renderEmptyState(state, visibleCount, counts) {
    if (visibleCount > 0) {
      elements.emptyState.hidden = true;
      return;
    }

    elements.emptyState.hidden = false;
    const hasSearch = state.searchQuery.trim().length > 0;

    if (hasSearch) {
      elements.emptyTitle.textContent = 'No matching tasks';
      elements.emptyDescription.textContent = `No tasks match "${state.searchQuery.trim()}".`;
      elements.resetFiltersBtn.hidden = false;
      return;
    }

    if (counts.total === 0) {
      elements.emptyTitle.textContent = 'No tasks yet';
      elements.emptyDescription.textContent =
        'Add your first task above to get started. Everything saves automatically.';
      elements.resetFiltersBtn.hidden = true;
      return;
    }

    if (state.filter === 'active') {
      elements.emptyTitle.textContent = 'All caught up!';
      elements.emptyDescription.textContent =
        'Every task is completed. Switch to All or Completed to review finished work.';
      elements.resetFiltersBtn.hidden = false;
      return;
    }

    if (state.filter === 'completed') {
      elements.emptyTitle.textContent = 'No completed tasks yet';
      elements.emptyDescription.textContent =
        'Check off a task from your list and it will appear here.';
      elements.resetFiltersBtn.hidden = false;
      return;
    }

    elements.resetFiltersBtn.hidden = true;
  }

  function renderSummaryAndControls(state, counts) {
    elements.bentoTotal.textContent = String(counts.total);
    elements.bentoActive.textContent = String(counts.active);
    elements.bentoCompleted.textContent = String(counts.completed);

    elements.progressLabel.textContent = `${counts.completed} of ${counts.total} done`;
    elements.progressPercent.textContent = `${counts.percent}%`;
    elements.progressTrack.setAttribute('aria-valuenow', String(counts.percent));
    elements.progressFill.style.width = `${counts.percent}%`;

    elements.countAll.textContent = String(counts.total);
    elements.countActive.textContent = String(counts.active);
    elements.countCompleted.textContent = String(counts.completed);

    const filterButtons = elements.filterControls.querySelectorAll('[data-filter]');
    for (const button of filterButtons) {
      const isSelected = button.dataset.filter === state.filter;
      button.classList.toggle('is-active', isSelected);
      button.setAttribute('aria-selected', String(isSelected));
    }

    if (elements.sortSelect.value !== state.sortBy) {
      elements.sortSelect.value = state.sortBy;
    }
    if (elements.searchInput.value !== state.searchQuery) {
      elements.searchInput.value = state.searchQuery;
    }

    const itemNoun = counts.active === 1 ? 'item' : 'items';
    elements.itemsLeft.textContent = `${counts.active} ${itemNoun} left`;

    elements.toggleAllBtn.disabled = counts.total === 0;
    elements.toggleAllBtn.textContent =
      counts.total > 0 && counts.active === 0 ? 'Mark all active' : 'Mark all complete';

    elements.clearCompletedBtn.disabled = counts.completed === 0;
    elements.clearCompletedBtn.textContent =
      counts.completed > 0 ? `Clear completed (${counts.completed})` : 'Clear completed';
  }

  function focusTaskEditButton(taskId) {
    if (!taskId) {
      return;
    }
    for (const item of elements.taskList.children) {
      if (item.dataset.taskId === taskId) {
        const editBtn = item.querySelector('[data-action="edit"]');
        if (editBtn) {
          editBtn.focus();
        }
        break;
      }
    }
  }

  function handleActionSideEffects(meta) {
    if (!meta || !meta.action) {
      return;
    }

    switch (meta.action) {
      case 'add':
        hideToast();
        announce(`Added task: ${meta.task.title}`);
        break;
      case 'toggle':
        announce(
          meta.task.completed
            ? `Completed task: ${meta.task.title}`
            : `Marked task active: ${meta.task.title}`
        );
        break;
      case 'update':
        announce(`Updated task: ${meta.task.title}`);
        focusTaskEditButton(meta.task.id);
        break;
      case 'edit-cancel':
        focusTaskEditButton(meta.id);
        break;
      case 'delete': {
        const deletedTask = meta.deleted[0];
        showUndoToast(`Deleted "${deletedTask.title}"`);
        announce(`Deleted task: ${deletedTask.title}`);
        break;
      }
      case 'clear-completed': {
        const count = meta.deleted.length;
        showUndoToast(`Cleared ${count} completed ${count === 1 ? 'task' : 'tasks'}`);
        announce(`Cleared ${count} completed tasks`);
        break;
      }
      case 'restore':
        hideToast();
        announce(`Restored ${meta.count} ${meta.count === 1 ? 'task' : 'tasks'}`);
        break;
      case 'filter':
        announce(`Showing ${meta.filter} tasks`);
        break;
      case 'edit-start': {
        const editInput = elements.taskList.querySelector('.edit-input');
        if (editInput) {
          editInput.focus();
          const length = editInput.value.length;
          editInput.setSelectionRange(length, length);
        }
        break;
      }
      default:
        break;
    }
  }

  function render(state, meta) {
    const counts = getCounts(state);
    const visibleTasks = getVisibleTasks(state);
    const todayIso = getLocalTodayIso();

    renderSummaryAndControls(state, counts);

    const fragment = document.createDocumentFragment();
    for (const task of visibleTasks) {
      const isEditing = state.editingId === task.id;
      fragment.appendChild(createReadOrEditRow(task, isEditing, todayIso));
    }

    elements.taskList.replaceChildren(fragment);
    renderEmptyState(state, visibleTasks.length, counts);
    handleActionSideEffects(meta);
  }

  function createReadOrEditRow(task, isEditing, todayIso) {
    return isEditing ? createEditTaskRow(task) : createReadTaskRow(task, todayIso);
  }

  function clearFormError() {
    elements.formError.hidden = true;
    elements.formError.textContent = '';
    elements.todoInput.classList.remove('is-invalid');
  }

  function showFormError(message) {
    elements.formError.textContent = message;
    elements.formError.hidden = false;
    elements.todoInput.classList.add('is-invalid');
    elements.todoInput.focus();
  }

  // Event Handlers
  elements.form.addEventListener('submit', (event) => {
    event.preventDefault();
    const result = store.addTask({
      title: elements.todoInput.value,
      priority: elements.todoPriority.value,
      dueDate: elements.todoDueDate.value,
    });

    if (!result.ok) {
      showFormError(result.error);
      return;
    }

    clearFormError();
    elements.todoInput.value = '';
    elements.todoDueDate.value = '';
    elements.todoPriority.value = 'medium';
    elements.todoInput.focus();
  });

  elements.todoInput.addEventListener('input', () => {
    if (!elements.formError.hidden) {
      clearFormError();
    }
  });

  // Delegated Filter Tab Click Listener
  elements.filterControls.addEventListener('click', (event) => {
    const filterButton = event.target.closest('[data-filter]');
    if (!filterButton) {
      return;
    }
    store.setFilter(filterButton.dataset.filter);
  });

  // Delegated Task List Click Listener (Toggle, Edit, Delete, Cancel Edit)
  elements.taskList.addEventListener('click', (event) => {
    const actionBtn = event.target.closest('[data-action]');
    if (!actionBtn) {
      return;
    }
    const taskItem = actionBtn.closest('[data-task-id]');
    if (!taskItem) {
      return;
    }

    const taskId = taskItem.dataset.taskId;
    const action = actionBtn.dataset.action;

    if (action === 'toggle') {
      store.toggleTask(taskId);
    } else if (action === 'edit') {
      store.setEditingId(taskId);
    } else if (action === 'delete') {
      store.deleteTask(taskId);
    } else if (action === 'cancel-edit') {
      store.setEditingId(null);
    }
  });

  // Delegated Double-Click to Edit Task Title
  elements.taskList.addEventListener('dblclick', (event) => {
    const titleEl = event.target.closest('.task-title');
    if (!titleEl) {
      return;
    }
    const taskItem = titleEl.closest('[data-task-id]');
    if (taskItem) {
      store.setEditingId(taskItem.dataset.taskId);
    }
  });

  // Delegated Inline Edit Form Submit
  elements.taskList.addEventListener('submit', (event) => {
    const editForm = event.target.closest('.edit-form');
    if (!editForm) {
      return;
    }
    event.preventDefault();

    const taskItem = editForm.closest('[data-task-id]');
    if (!taskItem) {
      return;
    }

    const titleInput = editForm.querySelector('.edit-input');
    const priorityInput = editForm.querySelector('.edit-priority');
    const dueDateInput = editForm.querySelector('.edit-due-date');
    const errorEl = editForm.querySelector('.form-error');

    const result = store.updateTask(taskItem.dataset.taskId, {
      title: titleInput.value,
      priority: priorityInput.value,
      dueDate: dueDateInput.value,
    });

    if (!result.ok) {
      titleInput.classList.add('is-invalid');
      errorEl.textContent = result.error;
      errorEl.hidden = false;
      titleInput.focus();
    }
  });

  // Delegated Inline Edit Validation Reset
  elements.taskList.addEventListener('input', (event) => {
    const editInput = event.target.closest('.edit-input');
    if (!editInput) {
      return;
    }
    editInput.classList.remove('is-invalid');
    const editForm = editInput.closest('.edit-form');
    const errorEl = editForm && editForm.querySelector('.form-error');
    if (errorEl) {
      errorEl.hidden = true;
      errorEl.textContent = '';
    }
  });

  // Delegated Keyboard Shortcuts inside Inline Edit
  elements.taskList.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') {
      return;
    }
    const editForm = event.target.closest('.edit-form');
    if (editForm) {
      event.preventDefault();
      store.setEditingId(null);
    }
  });

  // Delegated Footer Bulk Actions
  elements.footerActions.addEventListener('click', (event) => {
    const bulkBtn = event.target.closest('[data-bulk-action]');
    if (!bulkBtn || bulkBtn.disabled) {
      return;
    }
    const action = bulkBtn.dataset.bulkAction;
    if (action === 'toggle-all') {
      store.toggleAll();
    } else if (action === 'clear-completed') {
      store.clearCompleted();
    }
  });

  elements.searchInput.addEventListener('input', (event) => {
    store.setSearchQuery(event.target.value);
  });

  elements.sortSelect.addEventListener('change', (event) => {
    store.setSortBy(event.target.value);
  });

  elements.resetFiltersBtn.addEventListener('click', () => {
    store.resetFilters();
  });

  elements.toastUndoBtn.addEventListener('click', () => {
    store.restoreLastDeleted();
  });

  // Delegated Aesthetic Palette Swatch Switcher
  elements.paletteControls.addEventListener('click', (event) => {
    const swatch = event.target.closest('[data-palette]');
    if (!swatch) {
      return;
    }
    const nextPalette = swatch.dataset.palette;
    applyPalette(nextPalette);
    savePalette(nextPalette);
    announce(`Theme changed to ${PALETTE_LABELS[nextPalette] || 'Classic Indigo'}`);
  });

  elements.themeToggle.addEventListener('click', () => {
    const current = elements.root.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    saveTheme(next);
  });

  // Keep state synced across browser tabs sharing window.localStorage
  window.addEventListener('storage', (event) => {
    if (event.key === STORAGE_KEY) {
      store.syncFromStorage();
    } else if (event.key === THEME_STORAGE_KEY) {
      applyTheme(loadTheme());
    } else if (event.key === PALETTE_STORAGE_KEY) {
      applyPalette(loadPalette());
    }
  });

  // Bootstrap Application
  applyTheme(loadTheme());
  applyPalette(loadPalette());
  store.subscribe(render);
  render(store.getState(), { action: 'init' });
})();
