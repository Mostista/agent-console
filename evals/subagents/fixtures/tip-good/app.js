const $ = (id) => document.getElementById(id);
function update() {
  const bill = parseFloat($('bill').value) || 0;
  const tip = parseFloat($('tip').value) || 0;
  const people = Math.max(1, parseInt($('people').value, 10) || 1);
  $('out').textContent = '$' + ((bill * (1 + tip / 100)) / people).toFixed(2);
}
['bill', 'tip', 'people'].forEach((id) => $(id).addEventListener('input', update));
update();
