(function () {
  'use strict';
  var KEY = 'kanban.board.v1';
  var COLS = ['todo', 'doing', 'done'];
  var NAMES = { todo: 'To do', doing: 'Doing', done: 'Done' };
  var state = { cards: [], search: '', sort: 'none', nextId: 1 };
  var editingId = null;
  var dragId = null;

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && Array.isArray(d.cards)) {
        state.cards = d.cards.filter(function (c) {
          return c && typeof c.title === 'string' && COLS.indexOf(c.status) !== -1;
        });
      }
      state.search = typeof d.search === 'string' ? d.search : '';
      state.sort = ['none', 'asc', 'desc'].indexOf(d.sort) !== -1 ? d.sort : 'none';
      state.cards.forEach(function (c) {
        if (typeof c.id !== 'number') c.id = state.nextId;
        state.nextId = Math.max(state.nextId, c.id + 1);
        if (typeof c.due !== 'string') c.due = '';
      });
    } catch (e) { /* ignore corrupt data */ }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  function visibleCards(status) {
    var q = state.search.trim().toLowerCase();
    var list = state.cards.filter(function (c) {
      return c.status === status && (!q || c.title.toLowerCase().indexOf(q) !== -1);
    });
    if (state.sort !== 'none') {
      var dir = state.sort === 'asc' ? 1 : -1;
      list = list.map(function (c, i) { return { c: c, i: i }; }).sort(function (a, b) {
        if (!a.c.due && !b.c.due) return a.i - b.i;
        if (!a.c.due) return 1;
        if (!b.c.due) return -1;
        if (a.c.due === b.c.due) return a.i - b.i;
        return a.c.due < b.c.due ? -dir : dir;
      }).map(function (x) { return x.c; });
    }
    return list;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(label, aria, onClick, disabled) {
    var b = el('button', null, label);
    b.type = 'button';
    b.setAttribute('aria-label', aria);
    b.disabled = !!disabled;
    b.addEventListener('click', onClick);
    return b;
  }

  function find(id) {
    for (var i = 0; i < state.cards.length; i++) if (state.cards[i].id === id) return state.cards[i];
    return null;
  }
  function moveCard(id, status) {
    var c = find(id);
    if (!c || COLS.indexOf(status) === -1 || c.status === status) return;
    c.status = status;
    save(); render();
  }

  function renderCard(c) {
    var li = el('li', 'card');
    li.draggable = editingId !== c.id;
    li.dataset.id = String(c.id);
    li.addEventListener('dragstart', function (e) {
      dragId = c.id;
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', String(c.id)); } catch (x) { /* ignore */ }
      li.classList.add('dragging');
    });
    li.addEventListener('dragend', function () { dragId = null; li.classList.remove('dragging'); });

    var idx = COLS.indexOf(c.status);
    if (editingId === c.id) {
      var input = el('input', 'edit-input');
      input.type = 'text';
      input.value = c.title;
      input.maxLength = 200;
      input.setAttribute('aria-label', 'Edit title');
      var err = el('div', 'error');
      err.setAttribute('role', 'alert');
      var commit = function () {
        var v = input.value.trim();
        if (!v) { err.textContent = 'Title cannot be blank.'; input.focus(); return; }
        c.title = v; editingId = null; save(); render();
      };
      var cancel = function () { editingId = null; render(); };
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        else if (e.key === 'Escape') { cancel(); }
      });
      li.appendChild(input);
      li.appendChild(err);
      var a = el('div', 'actions');
      a.appendChild(btn('Save', 'Save title', commit));
      a.appendChild(btn('Cancel', 'Cancel editing', cancel));
      li.appendChild(a);
      setTimeout(function () { input.focus(); input.select(); }, 0);
      return li;
    }

    li.appendChild(el('div', 'title', c.title));
    if (c.due) li.appendChild(el('div', 'due', 'Due: ' + c.due));
    var actions = el('div', 'actions');
    actions.appendChild(btn('← Prev', 'Move "' + c.title + '" to ' + (idx > 0 ? NAMES[COLS[idx - 1]] : 'previous column'),
      function () { moveCard(c.id, COLS[idx - 1]); }, idx === 0));
    actions.appendChild(btn('Next →', 'Move "' + c.title + '" to ' + (idx < 2 ? NAMES[COLS[idx + 1]] : 'next column'),
      function () { moveCard(c.id, COLS[idx + 1]); }, idx === 2));
    actions.appendChild(btn('Edit', 'Edit title of "' + c.title + '"', function () { editingId = c.id; render(); }));
    actions.appendChild(btn('Delete', 'Delete "' + c.title + '"', function () {
      state.cards = state.cards.filter(function (x) { return x.id !== c.id; });
      save(); render();
    }));
    li.appendChild(actions);
    return li;
  }

  function render() {
    COLS.forEach(function (s) {
      var ul = document.querySelector('.cards[data-status="' + s + '"]');
      ul.textContent = '';
      var list = visibleCards(s);
      if (!list.length) ul.appendChild(el('li', 'empty', 'No cards'));
      list.forEach(function (c) { ul.appendChild(renderCard(c)); });
    });
  }

  function init() {
    load();
    var search = document.getElementById('search');
    var sort = document.getElementById('sort');
    search.value = state.search;
    sort.value = state.sort;
    search.addEventListener('input', function () { state.search = search.value; save(); render(); });
    sort.addEventListener('change', function () { state.sort = sort.value; save(); render(); });

    var form = document.getElementById('add-form');
    var title = document.getElementById('new-title');
    var due = document.getElementById('new-due');
    var error = document.getElementById('form-error');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = title.value.trim();
      if (!v) { error.textContent = 'Title is required.'; title.focus(); return; }
      error.textContent = '';
      state.cards.push({ id: state.nextId++, title: v, due: due.value || '', status: 'todo' });
      title.value = ''; due.value = '';
      save(); render(); title.focus();
    });

    Array.prototype.forEach.call(document.querySelectorAll('.cards'), function (ul) {
      ul.addEventListener('dragover', function (e) { if (dragId != null) { e.preventDefault(); ul.classList.add('over'); } });
      ul.addEventListener('dragleave', function () { ul.classList.remove('over'); });
      ul.addEventListener('drop', function (e) {
        e.preventDefault(); ul.classList.remove('over');
        if (dragId != null) moveCard(dragId, ul.dataset.status);
        dragId = null;
      });
    });
    render();
  }
  init();
})();
