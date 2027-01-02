import { createServer } from 'node:http';
import { handle } from './api.js';
import { memoryStore } from './memory.js';
const store = memoryStore();
createServer(async (req, res) => {
  const body = [];
  for await (const chunk of req) body.push(chunk);
  const request = new Request('http://localhost' + req.url, {
    method: req.method,
    headers: req.headers,
    body: req.method === 'POST' ? Buffer.concat(body) : undefined,
  });
  const response = await handle(request, store);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}).listen(5055, '127.0.0.1');
