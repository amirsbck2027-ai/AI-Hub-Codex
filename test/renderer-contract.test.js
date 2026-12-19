const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');

test('every fixed renderer element reference exists in the workspace HTML', () => {
  const ids = [...html.matchAll(/\\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'HTML element IDs must be unique');
  const references = [...app.matchAll(/\\$\\(['"]([A-Za-z0-9_-]+)['"]\\)/g)].map(match => match[1]);
  const missing = [...new Set(references.filter(id => !ids.includes(id)))];
  assert.deepEqual(missing, [], 'Renderer references missing HTML IDs');
});
