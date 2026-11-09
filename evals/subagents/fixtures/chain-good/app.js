const KEY = 'chain-list';
let state = { items: [], history: [], next: 1 };
try { state = Object.assign(state, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
let editing = null;
let filter = '';

const save = () => localStorage.setItem(KEY, JSON.stringify(state));
// every add, edit and delete first pushes a snapshot of the list; undo pops it
const record = () => state.history.push(JSON.stringify(state.items));

function render() {
  const ul = document.getElementById('list');
  ul.innerHTML = '';
  state.items.forEach((it) => {
    if (!it.text.toLowerCase().includes(filter.toLowerCase())) return;
    const li = document.createElement('li');
    if (editing === it.id) {
      const input = document.createElement('input');
      input.value = it.text;
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(it.id, input.value); });
      const ok = document.createElement('button');
      ok.textContent = 'Save';
      ok.addEventListener('click', () => commit(it.id, input.value));
      li.append(input, ok);
    } else {
      const span = document.createElement('span');
      span.textContent = it.text;
      const ed = document.createElement('button');
      ed.textContent = 'Edit';
      ed.addEventListener('click', () => { editing = it.id; render(); });
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.addEventListener('click', () => { record(); state.items = state.items.filter((x) => x.id !== it.id); save(); render(); });
      li.append(span, ' ', ed, ' ', del);
    }
    ul.appendChild(li);
  });
  document.getElementById('undo').disabled = state.history.length === 0;
}

function commit(id, text) {
  editing = null;
  const t = text.trim();
  if (t) { record(); state.items = state.items.map((x) => (x.id === id ? { ...x, text: t } : x)); save(); }
  render();
}

document.getElementById('f').addEventListener('submit', (e) => {
  e.preventDefault();
  const box = document.getElementById('new');
  const t = box.value.trim();
  if (!t) return;
  record();
  state.items.push({ id: state.next++, text: t });
  box.value = '';
  save();
  render();
});
document.getElementById('q').addEventListener('input', (e) => { filter = e.target.value; render(); });
document.getElementById('undo').addEventListener('click', () => {
  const prev = state.history.pop();
  if (prev === undefined) return;
  state.items = JSON.parse(prev);
  save();
  render();
});
document.getElementById('export').addEventListener('click', () => {
  const shown = state.items.filter((it) => it.text.toLowerCase().includes(filter.toLowerCase()));
  const cell = (s) => (/[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
  const csv = ['text', ...shown.map((it) => cell(it.text))].join('\n') + '\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = 'items.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
});
render();
