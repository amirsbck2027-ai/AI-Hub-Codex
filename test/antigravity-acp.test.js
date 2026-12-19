const test = require('node:test');
const assert = require('node:assert/strict');
const { AntigravityACP } = require('../agent/antigravity-acp');

test('ACP client frames JSON-RPC requests as one line', async () => {
  const agent = new AntigravityACP({ cwd: process.cwd() });
  const writes = [];
  agent.proc = { killed: false, stdin: { write: line => writes.push(line) } };
  const pending = agent.request('initialize', { protocolVersion: 1 });
  const request = JSON.parse(writes[0]);
  assert.equal(request.method, 'initialize');
  assert.equal(request.jsonrpc, '2.0');
  assert.equal(writes[0].endsWith('\n'), true);
  agent._consume(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: 1 } }) + '\n');
  assert.deepEqual(await pending, { protocolVersion: 1 });
});

test('ACP client parses chunked responses and notifications', async () => {
  const agent = new AntigravityACP({ cwd: process.cwd() });
  const notifications = [];
  agent.on('notification', value => notifications.push(value));
  const writes = [];
  agent.proc = { killed: false, stdin: { write: line => writes.push(line) } };
  const pending = agent.request('session/new', { cwd: process.cwd(), mcpServers: [] });
  const id = JSON.parse(writes[0]).id;
  const stream = JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params: { update: { sessionUpdate: 'agent_message_chunk' } } }) + '\n' +
    JSON.stringify({ jsonrpc: '2.0', id, result: { sessionId: 'session-test' } }) + '\n';
  agent._consume(stream.slice(0, 21));
  assert.equal(notifications.length, 0);
  agent._consume(stream.slice(21));
  assert.equal(notifications.length, 1);
  assert.equal(notifications[0].params.update.sessionUpdate, 'agent_message_chunk');
  assert.deepEqual(await pending, { sessionId: 'session-test' });
});

test('ACP client rejects protocol errors and ignores unrelated responses', async () => {
  const agent = new AntigravityACP({ cwd: process.cwd() });
  const writes = [];
  agent.proc = { killed: false, stdin: { write: line => writes.push(line) } };
  const pending = agent.request('session/new', {});
  const id = JSON.parse(writes[0]).id;
  agent._consume(JSON.stringify({ jsonrpc: '2.0', id: id + 100, result: {} }) + '\n');
  agent._consume(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: 'authentication required' } }) + '\n');
  await assert.rejects(pending, /authentication required/);
});
