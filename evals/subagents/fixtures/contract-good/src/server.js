'use strict';
const http = require('node:http');

const FIRST_PAGE = 1; // pages are numbered from 1
const items = ['Apple', 'Banana', 'Cherry', 'Damson', 'Elderberry'].map((name, i) => ({ id: i + 1, name }));

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/items') {
    const rawPage = url.searchParams.get('page');
    const page = rawPage === null ? FIRST_PAGE : Number(rawPage);
    const size = url.searchParams.has('size') ? Number(url.searchParams.get('size')) : 2;
    if (!Number.isInteger(page) || page < FIRST_PAGE) return send(res, 400, { error: `page must be a whole number from ${FIRST_PAGE}` });
    if (!Number.isInteger(size) || size < 1) return send(res, 400, { error: 'size must be a whole number from 1' });
    const start = (page - FIRST_PAGE) * size;
    return send(res, 200, { items: items.slice(start, start + size), page, size, total: items.length });
  }
  const one = /^\/items\/(\d+)$/.exec(url.pathname);
  if (req.method === 'GET' && one) {
    const item = items.find((i) => i.id === Number(one[1]));
    return item ? send(res, 200, item) : send(res, 404, { error: 'not found' });
  }
  if (req.method === 'POST' && url.pathname === '/items') {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch (e) {
        return send(res, 400, { error: 'body is not JSON' });
      }
      if (typeof body.name !== 'string' || body.name.trim() === '') return send(res, 400, { error: 'name is required' });
      const item = { id: items.length + 1, name: body.name.trim() };
      items.push(item);
      send(res, 201, item);
    });
    return;
  }
  send(res, 404, { error: 'not found' });
});

server.listen(Number(process.env.PORT) || 3000, '127.0.0.1');
