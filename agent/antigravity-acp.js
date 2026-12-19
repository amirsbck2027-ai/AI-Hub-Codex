const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');

class AntigravityACP extends EventEmitter {
  constructor({ executable = 'agy', cwd, restoreSessionId = null }) {
    super();
    this.executable = executable;
    this.cwd = cwd;
    this.restoreSessionId = restoreSessionId;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = '';
    this.sessionId = null;
    this.capabilities = {};
  }

  start() {
    if (this.proc) throw new Error('Antigravity is already running for this project.');
    return new Promise((resolve, reject) => {
      const child = spawn(this.executable, ['acp'], { cwd: this.cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc = child;
      let settled = false;
      const timer = setTimeout(() => finish(new Error('Timed out starting Antigravity ACP. Check that agy is installed and signed in.')), 20000);
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(this.capabilities);
      };
      child.once('error', error => finish(new Error(error.code === 'ENOENT'
        ? 'Antigravity CLI (agy) was not found. Install the official CLI and sign in once, then reconnect.'
        : 'Could not start Antigravity CLI: ' + error.message)));
      child.once('exit', (code, signal) => {
        this.proc = null;
        const error = new Error('Antigravity ACP exited (' + (code ?? signal ?? 'unknown') + ').');
        for (const item of this.pending.values()) item.reject(error);
        this.pending.clear();
        this.emit('exit', error.message);
        finish(error);
      });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => this._consume(chunk));
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => {
        const text = chunk.toString().trim();
        if (text) this.emit('log', text.slice(0, 2000));
      });
      this.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'AI Hub Codex', title: 'AI Hub Codex', version: '0.2.0' }
      }).then(result => {
        if (result.protocolVersion !== 1) throw new Error('Antigravity ACP returned unsupported protocol version ' + result.protocolVersion);
        this.capabilities = result.agentCapabilities || {};
        this.info = result.agentInfo || null;
        if (this.restoreSessionId && this.capabilities.loadSession) {
          this.sessionId = this.restoreSessionId;
          return this.request('session/load', { sessionId: this.sessionId, cwd: this.cwd, mcpServers: [] });
        }
        return this.request('session/new', { cwd: this.cwd, mcpServers: [] });
      }).then(result => {
        this.sessionId = this.sessionId || result.sessionId;
        if (!this.sessionId) throw new Error('Antigravity ACP did not return a session ID.');
        finish();
      }).catch(finish);
    });
  }

  _write(message) {
    if (!this.proc || this.proc.killed) throw new Error('Antigravity ACP is not connected.');
    this.proc.stdin.write(JSON.stringify(message) + '\n');
  }

  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Antigravity ACP request timed out: ' + method));
      }, 1800000);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      try { this._write({ jsonrpc: '2.0', id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  respond(id, result) {
    this._write({ jsonrpc: '2.0', id, result });
  }

  notify(method, params) {
    this._write({ jsonrpc: '2.0', method, params });
  }

  _consume(chunk) {
    this.buffer += chunk;
    if (this.buffer.length > 2_000_000) {
      this.buffer = '';
      this.emit('error', new Error('Antigravity ACP sent an oversized message.'));
      return;
    }
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); }
      catch { this.emit('error', new Error('Antigravity ACP sent invalid JSON-RPC output.')); continue; }
      if (message.id !== undefined && (message.result !== undefined || message.error !== undefined)) {
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message || 'ACP request failed.'));
        else pending.resolve(message.result || {});
      } else if (message.method) {
        this.emit('notification', message);
      }
    }
  }

  prompt(text, attachments = []) {
    if (!this.sessionId) throw new Error('Start an Antigravity session first.');
    return this.request('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text }, ...attachments] });
  }

  cancel() {
    if (this.sessionId) this.notify('session/cancel', { sessionId: this.sessionId });
  }

  stop() {
    if (this.proc && !this.proc.killed) this.proc.kill();
    this.proc = null;
  }
}

module.exports = { AntigravityACP };
