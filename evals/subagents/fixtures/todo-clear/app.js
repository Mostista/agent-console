const KEY = 'todos';
let todos = JSON.parse(localStorage.getItem(KEY) || '[]');
const list = document.getElementById('list');
const input = document.getElementById('new');
const save = () => localStorage.setItem(KEY, JSON.stringify(todos));
function render() {
  list.innerHTML = '';
  todos.forEach((t, i) => {
    const li = document.createElement('li');
    if (t.done) li.className = 'done';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = t.done;
    box.onchange = () => { t.done = box.checked; save(); render(); };
    const span = document.createElement('span');
    span.textContent = t.text;
    const del = document.createElement('button');
    del.textContent = 'Delete';
    del.onclick = () => { todos.splice(i, 1); save(); render(); };
    li.append(box, span, del);
    list.append(li);
  });
}
document.getElementById('f').onsubmit = (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  todos.push({ text, done: false });
  input.value = '';
  save();
  render();
};
document.getElementById('clear').onclick = () => {
  if (!confirm('Remove every todo?')) return;
  todos = [];
  save();
  render();
};
render();
