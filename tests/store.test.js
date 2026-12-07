'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  STORAGE_KEY,
  THEME_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  createStore,
  getVisibleTasks,
  getCounts,
  getDueStatus,
  loadTheme,
  saveTheme,
  loadPalette,
  savePalette,
} = require('../js/store.js');

function createMockStorage(initialEntries = {}) {
  const map = new Map(Object.entries(initialEntries));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    snapshot() {
      return Object.fromEntries(map.entries());
    },
  };
}

function createIdFactory() {
  let seq = 0;
  return () => {
    seq += 1;
    return `id-${seq}`;
  };
}

describe('TodoStore CRUD and State Management', () => {
  it('creates, updates, toggles, and deletes tasks while rejecting empty titles', () => {
    const storage = createMockStorage();
    let clock = 1000;
    const store = createStore({
      storage,
      idGenerator: createIdFactory(),
      now: () => {
        clock += 100;
        return clock;
      },
    });

    const invalidAdd = store.addTask({ title: '   ' });
    assert.equal(invalidAdd.ok, false);
    assert.equal(store.getState().tasks.length, 0);

    const added = store.addTask({
      title: '  Learn   event delegation  ',
      priority: 'high',
      dueDate: '2026-12-19',
    });
    assert.equal(added.ok, true);
    assert.equal(added.task.title, 'Learn event delegation');
    assert.equal(added.task.priority, 'high');
    assert.equal(added.task.dueDate, '2026-12-19');
    assert.equal(added.task.completed, false);

    // Toggle completion
    const toggled = store.toggleTask('id-1');
    assert.equal(toggled.ok, true);
    assert.equal(toggled.task.completed, true);
    assert.deepEqual(getCounts(store.getState()), {
      total: 1,
      active: 0,
      completed: 1,
      percent: 100,
    });

    // Reject empty edit, then apply valid edit
    store.setEditingId('id-1');
    assert.equal(store.getState().editingId, 'id-1');

    const invalidUpdate = store.updateTask('id-1', { title: '   ' });
    assert.equal(invalidUpdate.ok, false);
    assert.equal(store.getState().editingId, 'id-1');

    const validUpdate = store.updateTask('id-1', {
      title: 'Master event delegation',
      priority: 'low',
      dueDate: '',
    });
    assert.equal(validUpdate.ok, true);
    assert.equal(validUpdate.task.title, 'Master event delegation');
    assert.equal(validUpdate.task.priority, 'low');
    assert.equal(validUpdate.task.dueDate, '');
    assert.equal(store.getState().editingId, null);

    // Delete and Undo restore
    const deleted = store.deleteTask('id-1');
    assert.equal(deleted.ok, true);
    assert.equal(store.getState().tasks.length, 0);

    const restored = store.restoreLastDeleted();
    assert.equal(restored.ok, true);
    assert.equal(store.getState().tasks.length, 1);
    assert.equal(store.getState().tasks[0].title, 'Master event delegation');
  });

  it('persists tasks, active filter, and sort order across reloads', () => {
    const storage = createMockStorage();
    const store1 = createStore({ storage, idGenerator: createIdFactory(), now: () => 1000 });

    store1.addTask({ title: 'First task', priority: 'low' });
    store1.addTask({ title: 'Second task', priority: 'high' });
    store1.toggleTask('id-1');
    store1.setFilter('active');
    store1.setSortBy('priority');

    // Simulate reload by constructing a brand-new store backed by same storage
    const store2 = createStore({ storage, idGenerator: createIdFactory(), now: () => 2000 });
    const state2 = store2.getState();

    assert.equal(state2.filter, 'active');
    assert.equal(state2.sortBy, 'priority');
    assert.equal(state2.tasks.length, 2);

    const visible = getVisibleTasks(state2);
    assert.equal(visible.length, 1);
    assert.equal(visible[0].id, 'id-2');
    assert.equal(visible[0].title, 'Second task');
  });

  it('recovers cleanly from corrupted localStorage data and handles storage exceptions', () => {
    const badStorage = createMockStorage({
      [STORAGE_KEY]: '{not-valid-json',
    });
    const store = createStore({ storage: badStorage });
    assert.equal(store.getState().tasks.length, 0);
    assert.equal(store.getState().filter, 'all');

    const mixedStorage = createMockStorage({
      [STORAGE_KEY]: JSON.stringify({
        tasks: [
          null,
          { id: 'bad', title: '   ' },
          { id: 'good-1', title: 'Valid task', completed: true, priority: 'invalid', dueDate: 'bad-date' },
        ],
        filter: 'unknown',
        sortBy: 'unknown',
      }),
    });
    const recoveredStore = createStore({ storage: mixedStorage });
    assert.equal(recoveredStore.getState().tasks.length, 1);
    assert.equal(recoveredStore.getState().tasks[0].priority, 'medium');
    assert.equal(recoveredStore.getState().tasks[0].dueDate, '');
    assert.equal(recoveredStore.getState().filter, 'all');
    assert.equal(recoveredStore.getState().sortBy, 'newest');

    const throwingStorage = {
      getItem() {
        return null;
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    const resilientStore = createStore({ storage: throwingStorage, idGenerator: createIdFactory() });
    const res = resilientStore.addTask({ title: 'Still works in memory' });
    assert.equal(res.ok, true);
    assert.equal(resilientStore.getState().tasks.length, 1);
  });

  it('supports All, Active, Completed filters, search queries, sorting, and bulk actions', () => {
    const storage = createMockStorage();
    const store = createStore({ storage, idGenerator: createIdFactory(), now: () => 5000 });

    store.addTask({ title: 'Write unit tests', priority: 'medium', dueDate: '2026-12-18' });
    store.addTask({ title: 'Build DOM renderer', priority: 'high', dueDate: '2026-12-10' });
    store.addTask({ title: 'Style dark theme', priority: 'low', dueDate: '' });

    store.toggleTask('id-1'); // Write unit tests -> completed

    // All (newest first)
    assert.deepEqual(
      getVisibleTasks(store.getState()).map((t) => t.id),
      ['id-3', 'id-2', 'id-1']
    );

    // Oldest sort
    store.setSortBy('oldest');
    assert.deepEqual(
      getVisibleTasks(store.getState()).map((t) => t.id),
      ['id-1', 'id-2', 'id-3']
    );

    // Priority sort (high -> medium -> low)
    store.setSortBy('priority');
    assert.deepEqual(
      getVisibleTasks(store.getState()).map((t) => t.id),
      ['id-2', 'id-1', 'id-3']
    );

    // Due date sort (earliest date first, undated last)
    store.setSortBy('dueDate');
    assert.deepEqual(
      getVisibleTasks(store.getState()).map((t) => t.id),
      ['id-2', 'id-1', 'id-3']
    );

    // Filter Active + Search
    store.setFilter('active');
    assert.deepEqual(
      getVisibleTasks(store.getState()).map((t) => t.id),
      ['id-2', 'id-3']
    );

    store.setSearchQuery('DOM');
    assert.deepEqual(
      getVisibleTasks(store.getState()).map((t) => t.id),
      ['id-2']
    );

    store.resetFilters();
    assert.equal(store.getState().filter, 'all');
    assert.equal(store.getState().searchQuery, '');

    // Filter Completed
    store.setFilter('completed');
    assert.deepEqual(
      getVisibleTasks(store.getState()).map((t) => t.id),
      ['id-1']
    );

    // Clear completed + Undo
    const cleared = store.clearCompleted();
    assert.equal(cleared.ok, true);
    assert.equal(cleared.count, 1);
    assert.equal(store.getState().tasks.length, 2);

    const restored = store.restoreLastDeleted();
    assert.equal(restored.ok, true);
    assert.equal(store.getState().tasks.length, 3);

    // Toggle all
    store.toggleAll();
    assert.equal(store.getState().tasks.every((t) => t.completed), true);
    store.toggleAll();
    assert.equal(store.getState().tasks.every((t) => !t.completed), true);
  });

  it('computes due date statuses and persists theme preferences', () => {
    assert.equal(getDueStatus('2026-12-06', '2026-12-07'), 'overdue');
    assert.equal(getDueStatus('2026-12-07', '2026-12-07'), 'today');
    assert.equal(getDueStatus('2026-12-19', '2026-12-07'), 'upcoming');
    assert.equal(getDueStatus('', '2026-12-07'), null);

    const storage = createMockStorage();
    assert.equal(loadTheme(storage), 'light');
    saveTheme('dark', storage);
    assert.equal(storage.getItem(THEME_STORAGE_KEY), 'dark');
    assert.equal(loadTheme(storage), 'dark');

    assert.equal(loadPalette(storage), 'classic');
    savePalette('matcha', storage);
    assert.equal(storage.getItem(PALETTE_STORAGE_KEY), 'matcha');
    assert.equal(loadPalette(storage), 'matcha');

    savePalette('nonexistent', storage);
    assert.equal(loadPalette(storage), 'classic');
  });
});
