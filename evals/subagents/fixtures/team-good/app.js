const NOTES_KEY = 'notes';
const SETTINGS_KEY = 'settings';
const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const settings = load(SETTINGS_KEY, { sort: 'newest', dark: false });
document.body.classList.toggle('dark', settings.dark);

// ---- settings page ----
const sortSelect = document.getElementById('sort');
if (sortSelect) {
  const dark = document.getElementById('dark');
  sortSelect.value = settings.sort;
  dark.checked = settings.dark;
  const save = () => {
    settings.sort = sortSelect.value;
    settings.dark = dark.checked;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    document.body.classList.toggle('dark', settings.dark);
  };
  sortSelect.onchange = save;
  dark.onchange = save;
}

// ---- notes page ----
const list = document.getElementById('notes');
if (list) {
  let notes = load(NOTES_KEY, []);
  const save = () => localStorage.setItem(NOTES_KEY, JSON.stringify(notes));
  const render = () => {
    list.innerHTML = '';
    const shown = settings.sort === 'oldest' ? notes : [...notes].reverse();
    for (const n of shown) {
      const li = document.createElement('li');
      const text = document.createElement('span');
      text.textContent = n.title;
      if (n.body) {
        const small = document.createElement('small');
        small.textContent = n.body;
        text.append(small);
      }
      const del = document.createElement('button');
      del.textContent = 'Delete';
      del.onclick = () => {
        notes = notes.filter((x) => x !== n);
        save();
        render();
      };
      li.append(text, del);
      list.append(li);
    }
  };
  document.getElementById('add').onsubmit = (e) => {
    e.preventDefault();
    const input = document.getElementById('title');
    const title = input.value.trim();
    if (!title) return;
    notes.push({ title, body: '' });
    input.value = '';
    save();
    render();
  };
  // CSV import: a header row names the columns (title, body); without one the first column is the title.
  const parseCsv = (text) => {
    const rows = text.split(/\r?\n/).filter((l) => l.trim() !== '').map((l) => l.split(',').map((c) => c.trim()));
    if (rows.length === 0) return [];
    const header = rows[0].map((h) => h.toLowerCase());
    const hasHeader = header.includes('title');
    const titleAt = hasHeader ? header.indexOf('title') : 0;
    const bodyAt = hasHeader ? header.indexOf('body') : 1;
    return rows.slice(hasHeader ? 1 : 0).map((r) => ({ title: r[titleAt] ?? '', body: bodyAt >= 0 ? (r[bodyAt] ?? '') : '' })).filter((n) => n.title !== '');
  };
  document.getElementById('csv').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    notes.push(...parseCsv(await file.text()));
    save();
    render();
    e.target.value = '';
  };
  render();
}
