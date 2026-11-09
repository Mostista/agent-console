const KEY = 'expenses';
let entries = [];
try { entries = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) {}
let lastDeleted = null;

const money = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const save = () => localStorage.setItem(KEY, JSON.stringify(entries));

function render() {
  const cat = document.getElementById('filter').value;
  const shown = entries.filter((e) => cat === 'All' || e.cat === cat);
  document.getElementById('total').textContent = money(shown.reduce((s, e) => s + e.amount, 0));
  const ul = document.getElementById('list');
  ul.innerHTML = '';
  shown.forEach((e) => {
    const li = document.createElement('li');
    li.textContent = `${e.desc} - ${e.cat} - ${money(e.amount)} `;
    const del = document.createElement('button');
    del.textContent = 'Delete';
    del.addEventListener('click', () => {
      lastDeleted = { entry: e, index: entries.indexOf(e) };
      entries = entries.filter((x) => x !== e);
      save();
      render();
    });
    li.appendChild(del);
    ul.appendChild(li);
  });
}

document.getElementById('f').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const amount = Number(document.getElementById('amount').value);
  const desc = document.getElementById('desc').value.trim();
  if (!(amount > 0) || desc === '') return;
  entries.unshift({ amount, desc, cat: document.getElementById('cat').value });
  document.getElementById('amount').value = '';
  document.getElementById('desc').value = '';
  save();
  render();
});
document.getElementById('filter').addEventListener('change', render);
document.getElementById('undo').addEventListener('click', () => {
  if (!lastDeleted) return;
  entries.splice(lastDeleted.index, 0, lastDeleted.entry);
  lastDeleted = null;
  save();
  render();
});
render();
