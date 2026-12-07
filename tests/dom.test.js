'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ROOT_DIR = path.resolve(__dirname, '..');
const INDEX_HTML = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
const STORE_JS = fs.readFileSync(path.join(ROOT_DIR, 'js/store.js'), 'utf8');
const APP_JS = fs.readFileSync(path.join(ROOT_DIR, 'js/app.js'), 'utf8');

function createDatasetProxy(attributes) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        if (typeof prop !== 'string') return undefined;
        const attr = 'data-' + prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        return attributes.get(attr);
      },
      set(_target, prop, value) {
        if (typeof prop !== 'string') return false;
        const attr = 'data-' + prop.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        attributes.set(attr, String(value));
        return true;
      },
    }
  );
}

class MockNode {
  constructor(tagName) {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = {};
    this._textContent = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.required = false;
    this.selected = false;
    this.noValidate = false;
    this.maxLength = 0;
    this.title = '';
    this.name = '';
    this.type = '';
    this.focused = false;
    this.dataset = createDatasetProxy(this.attributes);

    const classes = new Set();
    this._classes = classes;
    this.classList = {
      add: (...names) => names.forEach((n) => n && classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      toggle: (name, force) => {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) {
          classes.add(name);
          return true;
        }
        classes.delete(name);
        return false;
      },
      contains: (name) => classes.has(name),
    };
  }

  get className() {
    return Array.from(this._classes).join(' ');
  }

  set className(val) {
    this._classes.clear();
    String(val)
      .split(/\s+/)
      .filter(Boolean)
      .forEach((cls) => this._classes.add(cls));
  }

  get id() {
    return this.attributes.get('id') || '';
  }

  set id(val) {
    this.attributes.set('id', String(val));
  }

  get textContent() {
    if (this.children.length === 0) {
      return this._textContent;
    }
    return this._textContent + this.children.map((c) => c.textContent).join('');
  }

  set textContent(val) {
    this.children = [];
    this._textContent = val == null ? '' : String(val);
  }

  setAttribute(name, value) {
    if (name === 'class') {
      this.className = value;
      return;
    }
    if (name === 'hidden') {
      this.hidden = true;
    }
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    if (name === 'class') {
      return this.className;
    }
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  appendChild(node) {
    if (node.tagName === '#FRAGMENT') {
      const items = [...node.children];
      node.children = [];
      for (const item of items) {
        this.appendChild(item);
      }
      return node;
    }
    if (node.parentNode) {
      node.parentNode.children = node.parentNode.children.filter((c) => c !== node);
    }
    node.parentNode = this;
    this.children.push(node);
    return node;
  }

  append(...nodes) {
    for (const n of nodes) {
      this.appendChild(n);
    }
  }

  replaceChildren(...nodes) {
    this.children.forEach((c) => {
      c.parentNode = null;
    });
    this.children = [];
    this.append(...nodes);
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, []);
    }
    this.listeners.get(type).push(handler);
  }

  dispatchEvent(event) {
    event.target = event.target || this;
    let current = this;
    while (current) {
      event.currentTarget = current;
      const handlers = current.listeners.get(event.type) || [];
      for (const fn of handlers) {
        fn.call(current, event);
      }
      if (!event.bubbles) break;
      current = current.parentNode;
    }
  }

  focus() {
    this.focused = true;
  }

  setSelectionRange() {}

  matches(selector) {
    if (selector.startsWith('.')) {
      return this.classList.contains(selector.slice(1));
    }
    const attrMatch = selector.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
    if (attrMatch) {
      const [, attr, expected] = attrMatch;
      if (!this.attributes.has(attr)) return false;
      return expected === undefined ? true : this.attributes.get(attr) === expected;
    }
    return this.tagName === selector.toUpperCase();
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createEvent(type, extra = {}) {
  return {
    type,
    bubbles: true,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...extra,
  };
}

function createTestEnvironment(sharedStorageMap) {
  const byId = new Map();
  const reg = (id, tag) => {
    const el = new MockNode(tag);
    el.id = id;
    byId.set(id, el);
    return el;
  };

  const docEl = new MockNode('html');
  docEl.setAttribute('data-theme', 'light');
  docEl.setAttribute('data-palette', 'classic');

  const paletteControls = reg('palette-controls', 'div');
  for (const paletteVal of ['classic', 'matcha', 'sunset', 'lavender']) {
    const swatchBtn = new MockNode('button');
    swatchBtn.className = paletteVal === 'classic' ? 'palette-swatch is-active' : 'palette-swatch';
    swatchBtn.setAttribute('data-palette', paletteVal);
    swatchBtn.setAttribute('aria-pressed', String(paletteVal === 'classic'));
    const dot = new MockNode('span');
    dot.className = `swatch-dot swatch-${paletteVal}`;
    swatchBtn.appendChild(dot);
    paletteControls.appendChild(swatchBtn);
  }

  reg('theme-toggle', 'button');
  reg('bento-total', 'strong').textContent = '0';
  reg('bento-active', 'strong').textContent = '0';
  reg('bento-completed', 'strong').textContent = '0';
  reg('progress-label', 'span').textContent = '0 of 0 done';
  reg('progress-percent', 'span').textContent = '0%';
  reg('progress-bar-track', 'div');
  reg('progress-fill', 'div');

  const form = reg('todo-form', 'form');
  const todoInput = reg('todo-input', 'input');
  const todoPriority = reg('todo-priority', 'select');
  todoPriority.value = 'medium';
  const todoDueDate = reg('todo-due-date', 'input');
  const formError = reg('form-error', 'p');
  formError.hidden = true;
  form.append(todoInput, todoPriority, todoDueDate, formError);

  const filterControls = reg('filter-controls', 'div');
  for (const filterVal of ['all', 'active', 'completed']) {
    const btn = new MockNode('button');
    btn.className = filterVal === 'all' ? 'filter-tab is-active' : 'filter-tab';
    btn.setAttribute('data-filter', filterVal);
    btn.setAttribute('aria-selected', String(filterVal === 'all'));
    const countSpan = reg(`count-${filterVal}`, 'span');
    countSpan.textContent = '0';
    btn.appendChild(countSpan);
    filterControls.appendChild(btn);
  }

  reg('search-input', 'input');
  const sortSelect = reg('sort-select', 'select');
  sortSelect.value = 'newest';

  reg('task-list', 'ul');
  const emptyState = reg('empty-state', 'div');
  emptyState.hidden = true;
  reg('empty-title', 'h3');
  reg('empty-description', 'p');
  const resetFiltersBtn = reg('reset-filters-btn', 'button');
  resetFiltersBtn.hidden = true;

  reg('workspace-footer', 'footer');
  reg('items-left', 'span');
  const footerActions = reg('footer-actions', 'div');
  const toggleAllBtn = reg('toggle-all-btn', 'button');
  toggleAllBtn.setAttribute('data-bulk-action', 'toggle-all');
  const clearCompletedBtn = reg('clear-completed-btn', 'button');
  clearCompletedBtn.setAttribute('data-bulk-action', 'clear-completed');
  footerActions.append(toggleAllBtn, clearCompletedBtn);

  const toast = reg('toast', 'div');
  toast.hidden = true;
  reg('toast-message', 'span');
  reg('toast-undo-btn', 'button');
  reg('sr-announcer', 'div');

  const storage = {
    getItem(k) {
      return sharedStorageMap.has(k) ? sharedStorageMap.get(k) : null;
    },
    setItem(k, v) {
      sharedStorageMap.set(k, String(v));
    },
    removeItem(k) {
      sharedStorageMap.delete(k);
    },
  };

  const document = {
    documentElement: docEl,
    getElementById(id) {
      return byId.get(id) || null;
    },
    createElement(tag) {
      return new MockNode(tag);
    },
    createElementNS(_ns, tag) {
      return new MockNode(tag);
    },
    createDocumentFragment() {
      return new MockNode('#FRAGMENT');
    },
  };

  const windowObj = {
    localStorage: storage,
    requestAnimationFrame(cb) {
      cb();
    },
    setTimeout() {
      return 1;
    },
    clearTimeout() {},
    addEventListener() {},
  };

  const context = {
    window: windowObj,
    document,
    crypto: undefined,
    Date,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON,
    Math,
    Error,
  };
  context.globalThis = context;
  windowObj.TodoStore = undefined;

  vm.createContext(context);
  vm.runInContext(STORE_JS, context);
  windowObj.TodoStore = context.TodoStore;
  vm.runInContext(APP_JS, context);

  return { byId, docEl, storage };
}

describe('TaskFlow DOM & Delegated Event Integration', () => {
  it('verifies every getElementById in js/app.js exists in index.html', () => {
    const idLookups = [...APP_JS.matchAll(/document\.getElementById\('([^']+)'\)/g)].map((m) => m[1]);
    assert.ok(idLookups.length > 0);
    for (const id of idLookups) {
      assert.match(
        INDEX_HTML,
        new RegExp(`id="${id}"`),
        `Expected id="${id}" from js/app.js to exist in index.html`
      );
    }
  });

  it('handles full CRUD, inline edit, delegated events, filtering, undo, and reload persistence', () => {
    const sharedStorage = new Map();
    const env1 = createTestEnvironment(sharedStorage);
    const { byId, docEl } = env1;

    // 1. Initial empty state
    assert.equal(byId.get('empty-state').hidden, false);
    assert.equal(byId.get('items-left').textContent, '0 items left');

    // 2. Empty submit triggers inline validation error
    byId.get('todo-form').dispatchEvent(createEvent('submit'));
    assert.equal(byId.get('form-error').hidden, false);
    assert.equal(byId.get('todo-input').classList.contains('is-invalid'), true);

    // Typing clears validation error
    byId.get('todo-input').value = 'Write integration tests';
    byId.get('todo-input').dispatchEvent(createEvent('input'));
    assert.equal(byId.get('form-error').hidden, true);
    assert.equal(byId.get('todo-input').classList.contains('is-invalid'), false);

    // 3. Submit two tasks
    byId.get('todo-priority').value = 'high';
    byId.get('todo-due-date').value = '2026-12-19';
    byId.get('todo-form').dispatchEvent(createEvent('submit'));

    byId.get('todo-input').value = 'Review localStorage sync';
    byId.get('todo-priority').value = 'low';
    byId.get('todo-form').dispatchEvent(createEvent('submit'));

    const taskList = byId.get('task-list');
    assert.equal(taskList.children.length, 2);
    assert.equal(byId.get('count-all').textContent, '2');
    assert.equal(byId.get('count-active').textContent, '2');
    assert.equal(byId.get('count-completed').textContent, '0');
    assert.equal(byId.get('bento-total').textContent, '2');
    assert.equal(byId.get('bento-active').textContent, '2');
    assert.equal(byId.get('bento-completed').textContent, '0');
    assert.equal(byId.get('empty-state').hidden, true);

    // 4. Delegated toggle click on nested SVG inside toggle button
    const firstRow = taskList.children[0];
    const toggleBtn = firstRow.querySelector('[data-action="toggle"]');
    const nestedSvg = toggleBtn.children[0];
    nestedSvg.dispatchEvent(createEvent('click'));

    assert.equal(byId.get('count-active').textContent, '1');
    assert.equal(byId.get('count-completed').textContent, '1');
    assert.equal(byId.get('bento-active').textContent, '1');
    assert.equal(byId.get('bento-completed').textContent, '1');
    assert.equal(byId.get('progress-label').textContent, '1 of 2 done');
    assert.equal(byId.get('progress-percent').textContent, '50%');

    // 5. Delegated filter tab clicks
    const activeTab = byId.get('filter-controls').querySelector('[data-filter="active"]');
    activeTab.children[0].dispatchEvent(createEvent('click'));
    assert.equal(taskList.children.length, 1);
    assert.equal(taskList.children[0].querySelector('.task-title').textContent, 'Write integration tests');

    const completedTab = byId.get('filter-controls').querySelector('[data-filter="completed"]');
    completedTab.dispatchEvent(createEvent('click'));
    assert.equal(taskList.children.length, 1);
    assert.equal(taskList.children[0].querySelector('.task-title').textContent, 'Review localStorage sync');

    // Switch back to All
    byId.get('filter-controls').querySelector('[data-filter="all"]').dispatchEvent(createEvent('click'));
    assert.equal(taskList.children.length, 2);

    // 6. Delegated double-click to edit, Escape cancels, Edit button + Submit saves
    taskList.children[1].querySelector('.task-title').dispatchEvent(createEvent('dblclick'));
    assert.equal(taskList.children[1].classList.contains('is-editing'), true);
    taskList.children[1].querySelector('.edit-input').dispatchEvent(createEvent('keydown', { key: 'Escape' }));
    assert.equal(taskList.children[1].classList.contains('is-editing'), false);

    taskList.children[1].querySelector('[data-action="edit"]').dispatchEvent(createEvent('click'));
    const editForm = taskList.children[1].querySelector('.edit-form');
    editForm.querySelector('.edit-input').value = 'Master state & localStorage';
    editForm.dispatchEvent(createEvent('submit'));
    assert.equal(taskList.children[1].querySelector('.task-title').textContent, 'Master state & localStorage');

    // 7. Delete + Undo toast
    taskList.children[0].querySelector('[data-action="delete"]').dispatchEvent(createEvent('click'));
    assert.equal(taskList.children.length, 1);
    assert.equal(byId.get('toast').hidden, false);

    byId.get('toast-undo-btn').dispatchEvent(createEvent('click'));
    assert.equal(taskList.children.length, 2);
    assert.equal(byId.get('toast').hidden, true);

    // 8. Aesthetic palette + dark theme toggle + Reload persistence
    const matchaSwatch = byId.get('palette-controls').querySelector('[data-palette="matcha"]');
    matchaSwatch.children[0].dispatchEvent(createEvent('click'));
    assert.equal(docEl.getAttribute('data-palette'), 'matcha');
    assert.equal(matchaSwatch.getAttribute('aria-pressed'), 'true');

    byId.get('theme-toggle').dispatchEvent(createEvent('click'));
    assert.equal(docEl.getAttribute('data-theme'), 'dark');
    byId.get('filter-controls').querySelector('[data-filter="active"]').dispatchEvent(createEvent('click'));

    // Simulate full browser reload with same window.localStorage map
    const env2 = createTestEnvironment(sharedStorage);
    assert.equal(env2.docEl.getAttribute('data-theme'), 'dark');
    assert.equal(env2.docEl.getAttribute('data-palette'), 'matcha');
    assert.equal(env2.byId.get('bento-total').textContent, '2');
    assert.equal(env2.byId.get('bento-active').textContent, '1');
    assert.equal(env2.byId.get('bento-completed').textContent, '1');
    assert.equal(env2.byId.get('count-all').textContent, '2');
    assert.equal(env2.byId.get('count-active').textContent, '1');
    assert.equal(env2.byId.get('count-completed').textContent, '1');
    assert.equal(env2.byId.get('task-list').children.length, 1);
    assert.equal(
      env2.byId.get('task-list').children[0].querySelector('.task-title').textContent,
      'Master state & localStorage'
    );
  });
});
