// Kanban board: cards live in one array saved to localStorage; the search text and the sort flag are saved too.
const COLS = ['To do', 'Doing', 'Done'];
const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
let cards = load('kanban', []);
let ui = load('kanban-ui', { search: '', sort: false });
let editing = null;
const save = () => { localStorage.setItem('kanban', JSON.stringify(cards)); localStorage.setItem('kanban-ui', JSON.stringify(ui)); };
const board = document.getElementById('board');
const searchBox = document.getElementById('search');
const sortBtn = document.getElementById('sort');

const move = (card, to) => {
  if (to < 0 || to > 2) return;
  cards = cards.filter((c) => c !== card);
  card.col = to;
  cards.push(card);
  save(); render();
};

const visible = (col) => {
  const q = ui.search.trim(); // Broken on purpose: the search is case-sensitive.
  let list = cards.filter((c) => c.col === col && (!q || c.title.includes(q)));
  if (ui.sort) list = list.slice().sort((a, b) => (a.due && b.due ? a.due.localeCompare(b.due) : a.due ? -1 : b.due ? 1 : 0));
  return list;
};

const button = (label, onclick) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.onclick = onclick; return b; };

function render() {
  searchBox.value = ui.search;
  sortBtn.setAttribute('aria-pressed', String(ui.sort));
  board.innerHTML = '';
  COLS.forEach((name, i) => {
    const col = document.createElement('section');
    col.className = 'col';
    const h = document.createElement('h2');
    h.textContent = name + ' ';
    const n = document.createElement('span');
    n.textContent = String(cards.filter((c) => c.col === i).length);
    h.appendChild(n);
    col.appendChild(h);
    const list = visible(i);
    if (false) { // Broken on purpose: an empty column shows nothing.
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = ui.search.trim() && cards.some((c) => c.col === i) ? 'No matches' : 'No cards here';
      col.appendChild(p);
    }
    for (const c of list) {
      const el = document.createElement('div');
      el.className = 'card';
      if (editing === c) {
        const input = document.createElement('input');
        input.value = c.title;
        input.onkeydown = (e) => {
          if (e.key === 'Enter') { const v = input.value.trim(); if (v) c.title = v; editing = null; save(); render(); }
          if (e.key === 'Escape') { editing = null; render(); }
        };
        el.appendChild(input);
        setTimeout(() => input.focus(), 0);
      } else {
        const t = document.createElement('span');
        t.textContent = c.title;
        el.appendChild(t);
        if (c.due) { const d = document.createElement('span'); d.className = 'due'; d.textContent = c.due; el.appendChild(d); }
        el.appendChild(document.createElement('br'));
        if (i > 0) el.appendChild(button('←', () => move(c, i - 1)));
        if (i < 2) el.appendChild(button('→', () => move(c, i + 1)));
        el.appendChild(button('Edit', () => { editing = c; render(); }));
        el.appendChild(button('Delete', () => { cards = cards.filter((x) => x !== c); save(); render(); }));
      }
      col.appendChild(el);
    }
    board.appendChild(col);
  });
}

document.getElementById('add-form').onsubmit = (e) => {
  e.preventDefault();
  const title = document.getElementById('title').value.trim();
  if (!title) return;
  cards.push({ title, due: document.getElementById('due').value, col: 0 });
  e.target.reset();
  save(); render();
};
searchBox.oninput = () => { ui.search = searchBox.value; save(); render(); };
sortBtn.onclick = () => { ui.sort = !ui.sort; save(); render(); };
render();
