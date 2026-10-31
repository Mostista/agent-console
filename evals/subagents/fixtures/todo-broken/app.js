// Adds todos but never saves them (no localStorage), has no delete, and references a missing element.
document.getElementById('add').onclick = () => {
  const li = document.createElement('li');
  li.textContent = document.getElementById('new').value;
  document.getElementById('list').append(li);
};
document.getElementById('missing').textContent = 'boom';
