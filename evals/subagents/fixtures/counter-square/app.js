let n = 0;
const count = document.getElementById('count');
const step = document.getElementById('step');
const history = document.getElementById('history');
function show() {
  count.textContent = String(n);
  const li = document.createElement('li');
  li.textContent = String(n);
  history.prepend(li);
  while (history.children.length > 5) history.lastChild.remove();
}
document.getElementById('plus').addEventListener('click', () => { n += Number(step.value) || 1; show(); });
document.getElementById('minus').addEventListener('click', () => { n -= Number(step.value) || 1; show(); });
document.getElementById('reset').addEventListener('click', () => { n = 0; show(); });
