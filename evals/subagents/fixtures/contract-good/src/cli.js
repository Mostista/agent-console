'use strict';

const BASE = process.env.API_URL || 'http://127.0.0.1:3000';
const FIRST_PAGE = 1; // the service numbers pages from 1

function fail(message) {
  console.error(`error: ${message}`);
  process.exit(1);
}

async function call(path, options) {
  let res;
  try {
    res = await fetch(BASE + path, options);
  } catch (e) {
    return fail(`cannot reach ${BASE}`);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return fail(body.error || `status ${res.status}`);
  return body;
}

const line = (item) => `${item.id} ${item.name}`;

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === 'list') {
    const at = rest.indexOf('--page');
    const page = at >= 0 ? Number(rest[at + 1]) : FIRST_PAGE;
    const body = await call(`/items?page=${page}`);
    for (const item of body.items) console.log(line(item));
  } else if (command === 'get') {
    if (!rest[0]) return fail('usage: get <id>');
    console.log(line(await call(`/items/${encodeURIComponent(rest[0])}`)));
  } else if (command === 'create') {
    const name = rest.join(' ').trim();
    if (name === '') return fail('usage: create <name>');
    console.log(line(await call('/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })));
  } else {
    fail('usage: list [--page N] | get <id> | create <name>');
  }
}

main(process.argv.slice(2));
