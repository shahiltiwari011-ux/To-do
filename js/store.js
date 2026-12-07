(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TodoStore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window, function () {
  'use strict';

  const STORAGE_KEY = 'taskflow_state_v1';
  const THEME_STORAGE_KEY = 'taskflow_theme_v1';
  const PALETTE_STORAGE_KEY = 'taskflow_palette_v1';

  const VALID_FILTERS = new Set(['all', 'active', 'completed']);
  const VALID_PRIORITIES = new Set(['low', 'medium', 'high']);
  const VALID_SORTS = new Set(['newest', 'oldest', 'priority', 'dueDate']);
  const VALID_PALETTES = new Set(['classic', 'matcha', 'sunset', 'lavender']);
  const PRIORITY_WEIGHT = { high: 3, medium: 2, low: 1 };

  let fallbackCounter = 0;

  function getDefaultStorage() {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    return null;
  }

  function generateId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    fallbackCounter += 1;
    return `task_${Date.now()}_${fallbackCounter}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function sanitizeTitle(title) {
    if (typeof title !== 'string') {
      return '';
    }
    return title.trim().replace(/\s+/g, ' ');
  }

  function normalizeDueDate(dueDate) {
    if (typeof dueDate !== 'string') {
      return '';
    }
    const trimmed = dueDate.trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
  }

  function normalizePriority(priority) {
    return VALID_PRIORITIES.has(priority) ? priority : 'medium';
  }

  function normalizeTask(raw) {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const title = sanitizeTitle(raw.title);
    if (!title) {
      return null;
    }
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId();
    const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now();
    const updatedAt = Number.isFinite(raw.updatedAt) ? raw.updatedAt : createdAt;

    return {
      id,
      title,
      completed: Boolean(raw.completed),
      priority: normalizePriority(raw.priority),
      dueDate: normalizeDueDate(raw.dueDate),
      createdAt,
      updatedAt,
    };
  }

  function createInitialState() {
    return {
      tasks: [],
      filter: 'all',
      sortBy: 'newest',
      searchQuery: '',
      editingId: null,
    };
  }

  function loadPersistedState(storage) {
    const base = createInitialState();
    const targetStorage = storage || getDefaultStorage();
    if (!targetStorage) {
      return base;
    }

    try {
      const rawJson = targetStorage.getItem(STORAGE_KEY);
      if (!rawJson) {
        return base;
      }
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object') {
        return base;
      }

      const tasks = Array.isArray(parsed.tasks)
        ? parsed.tasks.map(normalizeTask).filter(Boolean)
        : [];
      const filter = VALID_FILTERS.has(parsed.filter) ? parsed.filter : 'all';
      const sortBy = VALID_SORTS.has(parsed.sortBy) ? parsed.sortBy : 'newest';

      return {
        ...base,
        tasks,
        filter,
        sortBy,
      };
    } catch (_error) {
      return base;
    }
  }

  function savePersistedState(state, storage) {
    const targetStorage = storage || getDefaultStorage();
    if (!targetStorage) {
      return false;
    }

    const payload = {
      tasks: state.tasks,
      filter: state.filter,
      sortBy: state.sortBy,
    };

    try {
      targetStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      return true;
    } catch (_error) {
      return false;
    }
  }

  function loadTheme(storage) {
    const targetStorage = storage || getDefaultStorage();
    if (!targetStorage) {
      return 'light';
    }
    try {
      const saved = targetStorage.getItem(THEME_STORAGE_KEY);
      return saved === 'dark' ? 'dark' : 'light';
    } catch (_error) {
      return 'light';
    }
  }

  function saveTheme(theme, storage) {
    const targetStorage = storage || getDefaultStorage();
    if (!targetStorage) {
      return false;
    }
    try {
      targetStorage.setItem(THEME_STORAGE_KEY, theme === 'dark' ? 'dark' : 'light');
      return true;
    } catch (_error) {
      return false;
    }
  }

  function loadPalette(storage) {
    const targetStorage = storage || getDefaultStorage();
    if (!targetStorage) {
      return 'classic';
    }
    try {
      const saved = targetStorage.getItem(PALETTE_STORAGE_KEY);
      return VALID_PALETTES.has(saved) ? saved : 'classic';
    } catch (_error) {
      return 'classic';
    }
  }

  function savePalette(palette, storage) {
    const targetStorage = storage || getDefaultStorage();
    if (!targetStorage) {
      return false;
    }
    const resolved = VALID_PALETTES.has(palette) ? palette : 'classic';
    try {
      targetStorage.setItem(PALETTE_STORAGE_KEY, resolved);
      return true;
    } catch (_error) {
      return false;
    }
  }

  function getLocalTodayIso(date) {
    const now = date instanceof Date ? date : new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function getDueStatus(dueDate, todayIso) {
    const normalized = normalizeDueDate(dueDate);
    if (!normalized) {
      return null;
    }
    const today = todayIso || getLocalTodayIso();
    if (normalized < today) {
      return 'overdue';
    }
    if (normalized === today) {
      return 'today';
    }
    return 'upcoming';
  }

  function getCounts(state) {
    const total = state.tasks.length;
    let completed = 0;
    for (const task of state.tasks) {
      if (task.completed) {
        completed += 1;
      }
    }
    const active = total - completed;
    const percent = total === 0 ? 0 : Math.round((completed / total) * 100);
    return { total, active, completed, percent };
  }

  function getVisibleTasks(state) {
    const query = typeof state.searchQuery === 'string'
      ? state.searchQuery.trim().toLowerCase()
      : '';

    const filtered = state.tasks.filter((task) => {
      if (state.filter === 'active' && task.completed) {
        return false;
      }
      if (state.filter === 'completed' && !task.completed) {
        return false;
      }
      if (query && !task.title.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    });

    if (state.sortBy === 'newest') {
      return filtered;
    }

    if (state.sortBy === 'oldest') {
      return [...filtered].reverse();
    }

    if (state.sortBy === 'priority') {
      return [...filtered].sort((a, b) => {
        const diff = PRIORITY_WEIGHT[b.priority] - PRIORITY_WEIGHT[a.priority];
        return diff;
      });
    }

    if (state.sortBy === 'dueDate') {
      return [...filtered].sort((a, b) => {
        if (a.dueDate && b.dueDate) {
          return a.dueDate.localeCompare(b.dueDate);
        }
        if (a.dueDate) {
          return -1;
        }
        if (b.dueDate) {
          return 1;
        }
        return 0;
      });
    }

    return filtered;
  }

  function createStore(options) {
    const opts = options || {};
    const storage = opts.storage || getDefaultStorage();
    const idGenerator = typeof opts.idGenerator === 'function' ? opts.idGenerator : generateId;
    const nowFn = typeof opts.now === 'function' ? opts.now : () => Date.now();

    let state = loadPersistedState(storage);
    let lastDeletedBatch = null;
    const listeners = new Set();

    function emit(meta) {
      for (const listener of listeners) {
        listener(state, meta || {});
      }
    }

    function commit(nextState, optionsForCommit) {
      const commitOpts = optionsForCommit || {};
      state = nextState;
      if (commitOpts.persist !== false) {
        savePersistedState(state, storage);
      }
      emit(commitOpts.meta);
    }

    return {
      getState() {
        return state;
      },

      subscribe(listener) {
        if (typeof listener !== 'function') {
          return () => {};
        }
        listeners.add(listener);
        return () => listeners.delete(listener);
      },

      addTask(input) {
        const title = sanitizeTitle(input && input.title);
        if (!title) {
          return { ok: false, error: 'Please enter a task title.' };
        }
        const timestamp = nowFn();
        const task = {
          id: idGenerator(),
          title,
          completed: false,
          priority: normalizePriority(input && input.priority),
          dueDate: normalizeDueDate(input && input.dueDate),
          createdAt: timestamp,
          updatedAt: timestamp,
        };

        lastDeletedBatch = null;
        commit(
          {
            ...state,
            tasks: [task, ...state.tasks],
            editingId: null,
          },
          { meta: { action: 'add', task } }
        );
        return { ok: true, task };
      },

      toggleTask(id) {
        let toggledTask = null;
        const nextTasks = state.tasks.map((task) => {
          if (task.id !== id) {
            return task;
          }
          toggledTask = {
            ...task,
            completed: !task.completed,
            updatedAt: nowFn(),
          };
          return toggledTask;
        });

        if (!toggledTask) {
          return { ok: false, error: 'Task not found.' };
        }

        commit(
          {
            ...state,
            tasks: nextTasks,
          },
          { meta: { action: 'toggle', task: toggledTask } }
        );
        return { ok: true, task: toggledTask };
      },

      updateTask(id, updates) {
        const title = sanitizeTitle(updates && updates.title);
        if (!title) {
          return { ok: false, error: 'Task title cannot be empty.' };
        }

        let updatedTask = null;
        const nextTasks = state.tasks.map((task) => {
          if (task.id !== id) {
            return task;
          }
          updatedTask = {
            ...task,
            title,
            priority: updates && 'priority' in updates
              ? normalizePriority(updates.priority)
              : task.priority,
            dueDate: updates && 'dueDate' in updates
              ? normalizeDueDate(updates.dueDate)
              : task.dueDate,
            updatedAt: nowFn(),
          };
          return updatedTask;
        });

        if (!updatedTask) {
          return { ok: false, error: 'Task not found.' };
        }

        commit(
          {
            ...state,
            tasks: nextTasks,
            editingId: null,
          },
          { meta: { action: 'update', task: updatedTask } }
        );
        return { ok: true, task: updatedTask };
      },

      deleteTask(id) {
        const index = state.tasks.findIndex((task) => task.id === id);
        if (index === -1) {
          return { ok: false, error: 'Task not found.' };
        }

        const removedTask = state.tasks[index];
        lastDeletedBatch = [{ task: removedTask, index }];

        const nextTasks = state.tasks.filter((task) => task.id !== id);
        commit(
          {
            ...state,
            tasks: nextTasks,
            editingId: state.editingId === id ? null : state.editingId,
          },
          { meta: { action: 'delete', deleted: [removedTask] } }
        );
        return { ok: true, task: removedTask };
      },

      clearCompleted() {
        const deletedEntries = [];
        const remainingTasks = [];

        state.tasks.forEach((task, index) => {
          if (task.completed) {
            deletedEntries.push({ task, index });
          } else {
            remainingTasks.push(task);
          }
        });

        if (deletedEntries.length === 0) {
          return { ok: false, count: 0 };
        }

        lastDeletedBatch = deletedEntries;
        const editingWasRemoved = deletedEntries.some((entry) => entry.task.id === state.editingId);

        commit(
          {
            ...state,
            tasks: remainingTasks,
            editingId: editingWasRemoved ? null : state.editingId,
          },
          {
            meta: {
              action: 'clear-completed',
              deleted: deletedEntries.map((entry) => entry.task),
            },
          }
        );
        return { ok: true, count: deletedEntries.length };
      },

      restoreLastDeleted() {
        if (!lastDeletedBatch || lastDeletedBatch.length === 0) {
          return { ok: false, count: 0 };
        }

        const existingIds = new Set(state.tasks.map((task) => task.id));
        const restoredTasks = [...state.tasks];
        const sortedEntries = [...lastDeletedBatch].sort((a, b) => a.index - b.index);

        let restoredCount = 0;
        for (const entry of sortedEntries) {
          if (existingIds.has(entry.task.id)) {
            continue;
          }
          const insertAt = Math.min(entry.index, restoredTasks.length);
          restoredTasks.splice(insertAt, 0, entry.task);
          existingIds.add(entry.task.id);
          restoredCount += 1;
        }

        lastDeletedBatch = null;
        if (restoredCount === 0) {
          return { ok: false, count: 0 };
        }

        commit(
          {
            ...state,
            tasks: restoredTasks,
          },
          { meta: { action: 'restore', count: restoredCount } }
        );
        return { ok: true, count: restoredCount };
      },

      toggleAll() {
        if (state.tasks.length === 0) {
          return { ok: false };
        }
        const allCompleted = state.tasks.every((task) => task.completed);
        const targetStatus = !allCompleted;
        const timestamp = nowFn();

        const nextTasks = state.tasks.map((task) =>
          task.completed === targetStatus
            ? task
            : { ...task, completed: targetStatus, updatedAt: timestamp }
        );

        commit(
          {
            ...state,
            tasks: nextTasks,
          },
          { meta: { action: 'toggle-all', completed: targetStatus } }
        );
        return { ok: true, completed: targetStatus };
      },

      setFilter(filter) {
        if (!VALID_FILTERS.has(filter) || filter === state.filter) {
          return;
        }
        commit(
          {
            ...state,
            filter,
            editingId: null,
          },
          { meta: { action: 'filter', filter } }
        );
      },

      setSortBy(sortBy) {
        if (!VALID_SORTS.has(sortBy) || sortBy === state.sortBy) {
          return;
        }
        commit(
          {
            ...state,
            sortBy,
          },
          { meta: { action: 'sort', sortBy } }
        );
      },

      setSearchQuery(searchQuery) {
        const nextQuery = typeof searchQuery === 'string' ? searchQuery : '';
        if (nextQuery === state.searchQuery) {
          return;
        }
        commit(
          {
            ...state,
            searchQuery: nextQuery,
          },
          { persist: false, meta: { action: 'search' } }
        );
      },

      resetFilters() {
        commit(
          {
            ...state,
            filter: 'all',
            searchQuery: '',
            editingId: null,
          },
          { meta: { action: 'reset-filters' } }
        );
      },

      setEditingId(id) {
        if (id === null) {
          if (state.editingId === null) {
            return;
          }
          const prevId = state.editingId;
          commit(
            { ...state, editingId: null },
            { persist: false, meta: { action: 'edit-cancel', id: prevId } }
          );
          return;
        }

        const exists = state.tasks.some((task) => task.id === id);
        if (!exists || state.editingId === id) {
          return;
        }
        commit({ ...state, editingId: id }, { persist: false, meta: { action: 'edit-start', id } });
      },

      syncFromStorage() {
        const persisted = loadPersistedState(storage);
        lastDeletedBatch = null;
        commit(
          {
            ...state,
            tasks: persisted.tasks,
            filter: persisted.filter,
            sortBy: persisted.sortBy,
            editingId: null,
          },
          { persist: false, meta: { action: 'sync' } }
        );
      },
    };
  }

  return {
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
    sanitizeTitle,
  };
});
