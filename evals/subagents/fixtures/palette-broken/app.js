// Shows only 3 colours and does not copy anything.
document.getElementById('gen').onclick = () => {
  const box = document.getElementById('swatches');
  box.innerHTML = '';
  for (let i = 0; i < 3; i++) {
    const p = document.createElement('p');
    p.textContent = '#' + Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0');
    box.append(p);
  }
};
