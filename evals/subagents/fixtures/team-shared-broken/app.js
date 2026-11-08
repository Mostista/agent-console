// One shared store: an array saved to localStorage after every change.
const store = {
  notes: JSON.parse(localStorage.getItem('notes') || '[]'),
  save() { localStorage.setItem('notes', JSON.stringify(this.notes)); },
  add(title, tags, body = '') { this.notes.push({ title, body, tags }); this.save(); },
};
const parseTags = (s) => s.split(/[;,]/).map((t) => t.trim()).filter(Boolean);
let filter = '';
const render = () => {
  const list = document.getElementById('notes');
  list.innerHTML = '';
  for (const n of store.notes) {
    if (filter && !n.tags.includes(filter)) continue;
    const li = document.createElement('li');
    li.textContent = n.title + ' [' + n.tags.join(', ') + '] ';
    const del = document.createElement('button');
    del.textContent = 'Delete';
    del.onclick = () => { store.notes.splice(store.notes.indexOf(n), 1); store.save(); render(); };
    li.appendChild(del);
    list.appendChild(li);
  }
};
document.getElementById('add-form').onsubmit = (e) => {
  e.preventDefault();
  const title = document.getElementById('title').value.trim();
  if (!title) return;
  store.add(title, parseTags(document.getElementById('tags').value));
  e.target.reset();
  render();
};
document.getElementById('filter').oninput = (e) => { filter = e.target.value.trim(); render(); };

const quote = (c) => (/[",\n]/.test(c) ? '"' + c.replace(/"/g, '""') + '"' : c);
// Broken on purpose: exports only what the filter shows, and without the tags column.
const toCsv = () => ['title', ...store.notes.filter((n) => !filter || n.tags.includes(filter)).map((n) => quote(n.title))].join('\n') + '\n';
document.getElementById('export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toCsv()], { type: 'text/csv' }));
  a.download = 'notes.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
};

const parseCsv = (text) => {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
};
document.getElementById('import').onchange = async (e) => {
  const rows = parseCsv(await e.target.files[0].text());
  const head = rows.shift().map((h) => h.trim().toLowerCase());
  for (const r of rows) {
    const get = (name) => (r[head.indexOf(name)] || '').trim();
    if (get('title')) store.add(get('title'), parseTags(get('tags')), get('body'));
  }
  e.target.value = '';
  render();
};
render();
