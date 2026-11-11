(function () {
  'use strict';
  var KEY = 'kanban-state-v1';
  var COLS = ['todo', 'doing', 'done'];
  var state = { cards: [], search: '', sort: 'none', nextId: 1 };

  try {
    var saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && Array.isArray(saved.cards)) {
      state.cards = saved.cards.filter(function (c) {
        return c && typeof c.title === 'string' && COLS.indexOf(c.status) !== -1;
      });
      state.search = typeof saved.search === 'string' ? saved.search : '';
      state.sort = ['asc', 'desc'].indexOf(saved.sort) !== -1 ? saved.sort : 'none';
      state.nextId = saved.nextId || 1;
      state.cards.forEach(function (c) { if (c.id >= state.nextId) state.nextId = c.id + 1; });
    }
  } catch (e) { /* ignore corrupt state */ }

  var searchEl = document.getElementById('search');
  var sortEl = document.getElementById('sort');
  searchEl.value = state.search;
  sortEl.value = state.sort;

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  function btn(text, label, onClick) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
  }

  function move(card, delta) {
    var i = COLS.indexOf(card.status) + delta;
    if (i < 0 || i >= COLS.length) return;
    card.status = COLS[i];
    save(); render();
  }

  function makeCard(card) {
    var el = document.createElement('div');
    el.className = 'card';
    el.draggable = true;
    el.dataset.id = card.id;

    var title = document.createElement('input');
    title.type = 'text';
    title.className = 'title';
    title.value = card.title;
    title.setAttribute('aria-label', 'Edit card title');
    title.addEventListener('blur', function () {
      var v = title.value.trim();
      if (!v) { title.value = card.title; return; }
      if (v !== card.title) { card.title = v; save(); }
      title.value = v;
    });
    title.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') title.blur();
      else if (e.key === 'Escape') { title.value = card.title; title.blur(); }
    });
    el.appendChild(title);

    if (card.due) {
      var due = document.createElement('div');
      due.className = 'due';
      due.textContent = 'Due: ' + card.due;
      el.appendChild(due);
    }

    var actions = document.createElement('div');
    actions.className = 'actions';
    var prev = btn('←', 'Previous', function () { move(card, -1); });
    var next = btn('→', 'Next', function () { move(card, 1); });
    prev.disabled = card.status === COLS[0];
    next.disabled = card.status === COLS[COLS.length - 1];
    var spacer = document.createElement('span');
    spacer.className = 'spacer';
    var del = btn('Delete', 'Delete', function () {
      state.cards = state.cards.filter(function (c) { return c !== card; });
      save(); render();
    });
    actions.appendChild(prev);
    actions.appendChild(next);
    actions.appendChild(spacer);
    actions.appendChild(del);
    el.appendChild(actions);

    el.addEventListener('dragstart', function (e) {
      e.dataTransfer.setData('text/plain', String(card.id));
      e.dataTransfer.effectAllowed = 'move';
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', function () { el.classList.remove('dragging'); });
    return el;
  }

  function render() {
    var q = state.search.trim().toLowerCase();
    COLS.forEach(function (status) {
      var box = document.querySelector('.cards[data-status="' + status + '"]');
      box.textContent = '';
      var list = state.cards.filter(function (c) {
        return c.status === status && c.title.toLowerCase().indexOf(q) !== -1;
      });
      if (state.sort !== 'none') {
        var dir = state.sort === 'asc' ? 1 : -1;
        list = list.slice().sort(function (a, b) {
          if (!a.due && !b.due) return 0;
          if (!a.due) return 1;
          if (!b.due) return -1;
          return a.due < b.due ? -dir : a.due > b.due ? dir : 0;
        });
      }
      if (!list.length) {
        var empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = 'No cards';
        box.appendChild(empty);
      }
      list.forEach(function (c) { box.appendChild(makeCard(c)); });
    });
  }

  document.getElementById('add-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var t = document.getElementById('new-title');
    var d = document.getElementById('new-due');
    var title = t.value.trim();
    if (!title) { t.focus(); return; }
    state.cards.push({ id: state.nextId++, title: title, due: d.value || '', status: 'todo' });
    t.value = ''; d.value = '';
    save(); render();
  });

  searchEl.addEventListener('input', function () {
    state.search = searchEl.value; save(); render();
  });
  sortEl.addEventListener('change', function () {
    state.sort = sortEl.value; save(); render();
  });

  Array.prototype.forEach.call(document.querySelectorAll('.cards'), function (box) {
    box.addEventListener('dragover', function (e) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      box.classList.add('over');
    });
    box.addEventListener('dragleave', function () { box.classList.remove('over'); });
    box.addEventListener('drop', function (e) {
      e.preventDefault();
      box.classList.remove('over');
      var id = Number(e.dataTransfer.getData('text/plain'));
      var card = state.cards.filter(function (c) { return c.id === id; })[0];
      if (card && card.status !== box.dataset.status) {
        card.status = box.dataset.status;
        save(); render();
      }
    });
  });

  render();
})();
