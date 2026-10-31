const FULL = 25 * 60;
let left = FULL;
let timer = null;
const show = () => {
  const m = String(Math.floor(left / 60)).padStart(2, '0');
  const s = String(left % 60).padStart(2, '0');
  document.getElementById('time').textContent = `${m}:${s}`;
};
document.getElementById('start').onclick = () => {
  if (timer) return;
  timer = setInterval(() => {
    left = Math.max(0, left - 1);
    show();
    if (left === 0) { clearInterval(timer); timer = null; }
  }, 1000);
};
document.getElementById('pause').onclick = () => { clearInterval(timer); timer = null; };
document.getElementById('reset').onclick = () => { clearInterval(timer); timer = null; left = FULL; show(); };
show();
