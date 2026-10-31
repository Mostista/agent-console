const box = document.getElementById('swatches');
const hex = () => '#' + Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0');
function generate() {
  box.innerHTML = '';
  for (let i = 0; i < 5; i++) {
    const c = hex();
    const sw = document.createElement('div');
    sw.className = 'swatch';
    sw.style.background = c;
    const label = document.createElement('span');
    label.textContent = c;
    sw.append(label);
    sw.onclick = () => navigator.clipboard.writeText(c);
    box.append(sw);
  }
}
document.getElementById('gen').onclick = generate;
generate();
