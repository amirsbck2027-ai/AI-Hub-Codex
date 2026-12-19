const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { AntigravityACP } = require('./agent/antigravity-acp');
const QRCode = require('qrcode');

const execFileAsync = promisify(execFile);
const running = new Map();
const agents = new Map();
const attachmentTokens = new Map();
let db, win;

function initDb() {
  const dir = path.join(app.getPath('userData'), 'workspace');
  fs.mkdirSync(dir, { recursive: true });
  db = new Database(path.join(dir, 'ai-hub.sqlite'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec("CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,root TEXT NOT NULL,created_at TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT,kind TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS project_brain(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,content TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS agent_sessions(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,provider_session_id TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);" +
    "CREATE TABLE IF NOT EXISTS agent_messages(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,provider_session_id TEXT NOT NULL,message_id TEXT NOT NULL,role TEXT NOT NULL,content TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(provider_session_id,message_id));");
}

function getProject(projectId) {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found.');
  return project;
}

function resolveProjectPath(project, relativePath, allowRoot = false) {
  if (typeof relativePath !== 'string' || path.isAbsolute(relativePath)) throw new Error('Choose a project-relative path.');
  const root = fs.realpathSync(project.root);
  const target = path.resolve(root, relativePath || '.');
  const relative = path.relative(root, target);
  if ((!allowRoot && !relative) || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
    throw new Error('Path must stay inside the selected project.');
  }
  const real = fs.realpathSync(target);
  const realRelative = path.relative(root, real);
  if ((!allowRoot && !realRelative) || realRelative === '..' || realRelative.startsWith('..' + path.sep) || path.isAbsolute(realRelative)) {
    throw new Error('Project symlinks cannot expose files outside the selected folder.');
  }
  return { root, target: real };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 900, minHeight: 620,
    backgroundColor: '#111214', title: 'AI Hub Codex',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

app.whenReady().then(() => {
  initDb();
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => {
  for (const child of running.values()) child.kill();
  for (const agent of agents.values()) agent.stop();
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('projects:list', () => db.prepare('SELECT * FROM projects ORDER BY created_at DESC').all());
ipcMain.handle('projects:create', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (result.canceled || !result.filePaths[0]) return null;
  const root = fs.realpathSync(result.filePaths[0]);
  if (!fs.statSync(root).isDirectory()) throw new Error('Choose a project folder.');
  const name = path.basename(root), id = crypto.randomUUID(), now = new Date().toISOString();
  db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(id, name, root, now);
  db.prepare('INSERT INTO project_brain(project_id,content,updated_at) VALUES(?,?,?)').run(id, '', now);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(id, 'project.created', root, now);
  return { id, name, root, created_at: now };
});
ipcMain.handle('projects:rename', (_event, { projectId, name }) => {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new Error('Project name must be 1–80 characters.');
  const project = getProject(projectId);
  db.prepare('UPDATE projects SET name=? WHERE id=?').run(name.trim(), projectId);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
    .run(projectId, 'project.renamed', 'Project label changed', new Date().toISOString());
  return { ...project, name: name.trim() };
});
ipcMain.handle('projects:detach', (_event, projectId) => {
  getProject(projectId);
  agents.get(projectId)?.stop();
  agents.delete(projectId);
  for (const [id, child] of running) { if (child.projectId === projectId) { child.kill(); running.delete(id); } }
  const remove = db.transaction(() => {
    db.prepare('DELETE FROM agent_messages WHERE project_id=?').run(projectId);
    db.prepare('DELETE FROM agent_sessions WHERE project_id=?').run(projectId);
    db.prepare('DELETE FROM project_brain WHERE project_id=?').run(projectId);
    db.prepare('DELETE FROM activity WHERE project_id=?').run(projectId);
    db.prepare('DELETE FROM projects WHERE id=?').run(projectId);
  });
  remove();
  return true;
});

ipcMain.handle('files:list', (_event, root) => {
  if (!root || !fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter(item => !item.name.startsWith('.'))
    .slice(0, 200).map(item => ({ name: item.name, directory: item.isDirectory() }));
});
ipcMain.handle('files:list-project', (_event, { projectId, directory = '' }) => {
  const project = getProject(projectId);
  const folder = directory ? resolveProjectPath(project, directory, true).target : fs.realpathSync(project.root);
  if (!fs.statSync(folder).isDirectory()) throw new Error('Folder not found.');
  return fs.readdirSync(folder, { withFileTypes: true })
    .filter(item => !item.name.startsWith('.') && !['node_modules', 'dist', 'build'].includes(item.name))
    .slice(0, 300).map(item => {
      const relativePath = path.posix.join(directory.replace(/\\/g, '/'), item.name);
      if (item.isSymbolicLink()) return { name: item.name, path: relativePath, directory: false, blocked: true };
      return { name: item.name, path: relativePath, directory: item.isDirectory(), blocked: false };
    });
});
ipcMain.handle('files:read', (_event, { projectId, relativePath }) => {
  const { target } = resolveProjectPath(getProject(projectId), relativePath);
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > 2_000_000) throw new Error('Only text files under 2 MB can be opened in the editor.');
  const content = fs.readFileSync(target, 'utf8');
  if (content.includes(String.fromCharCode(0))) throw new Error('This file appears to be binary.');
  return { content, sha: crypto.createHash('sha256').update(content).digest('hex') };
});
ipcMain.handle('files:write', (_event, { projectId, relativePath, content, expectedSha }) => {
  if (typeof content !== 'string' || content.length > 2_000_000) throw new Error('File content exceeds the 2 MB editor limit.');
  const project = getProject(projectId);
  const { target } = resolveProjectPath(project, relativePath);
  if (!fs.statSync(target).isFile()) throw new Error('Only existing files can be edited.');
  const current = fs.readFileSync(target, 'utf8');
  if (crypto.createHash('sha256').update(current).digest('hex') !== expectedSha) {
    throw new Error('This file changed on disk. Reopen it before saving to prevent overwriting newer work.');
  }
  const temporary = target + '.aihub-' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporary, content, 'utf8');
    fs.renameSync(temporary, target);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch {}
    throw error;
  }
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
    .run(projectId, 'file.edited', path.relative(project.root, target), new Date().toISOString());
  return { sha: crypto.createHash('sha256').update(content).digest('hex') };
});

ipcMain.handle('project:brain:get', (_event, projectId) => {
  getProject(projectId);
  return db.prepare('SELECT content,updated_at FROM project_brain WHERE project_id=?').get(projectId) || { content: '', updated_at: null };
});
ipcMain.handle('project:brain:save', (_event, { projectId, content }) => {
  if (typeof content !== 'string' || content.length > 100000) throw new Error('Project brain must be text under 100 KB.');
  getProject(projectId);
  const now = new Date().toISOString();
  db.prepare('INSERT INTO project_brain(project_id,content,updated_at) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at')
    .run(projectId, content, now);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'brain.updated', 'Project brain saved', now);
  return { updated_at: now };
});
ipcMain.handle('project:activity', (_event, projectId) =>
  db.prepare('SELECT kind,detail,created_at FROM activity WHERE project_id=? ORDER BY id DESC LIMIT 50').all(projectId));

function attachmentMime(file) {
  const ext = path.extname(file).toLowerCase();
  return ({ '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.gif':'image/gif', '.webp':'image/webp',
    '.pdf':'application/pdf', '.txt':'text/plain', '.md':'text/markdown', '.json':'application/json', '.js':'text/javascript',
    '.ts':'text/typescript', '.tsx':'text/typescript', '.jsx':'text/javascript', '.py':'text/x-python', '.html':'text/html',
    '.css':'text/css', '.csv':'text/csv', '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx':'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.rtf':'application/rtf', '.xml':'application/xml', '.yaml':'text/yaml', '.yml':'text/yaml' })[ext] || 'application/octet-stream';
}
ipcMain.handle('agent:attachments:choose', async (_event, projectId) => {
  const project = getProject(projectId);
  const result = await dialog.showOpenDialog(win, {
    title: 'Attach files to this agent message', defaultPath: project.root,
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Supported files', extensions: ['png','jpg','jpeg','gif','webp','pdf','txt','md','json','js','ts','tsx','jsx','py','html','css','csv','docx','xlsx','pptx','rtf','xml','yaml','yml'] }]
  });
  if (result.canceled) return [];
  if (result.filePaths.length > 10) throw new Error('Attach up to 10 files at a time.');
  let total = 0;
  return result.filePaths.map(file => {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 25_000_000) throw new Error('Each attachment must be a file under 25 MB.');
    total += stat.size;
    if (total > 30_000_000) throw new Error('Selected attachments exceed 30 MB total.');
    const id = crypto.randomUUID();
    attachmentTokens.set(id, file);
    return { id, name: path.basename(file), size: stat.size, mimeType: attachmentMime(file) };
  });
});

ipcMain.handle('agent:status', (_event, projectId) => {
  const agent = agents.get(projectId);
  return agent ? { connected: true, info: agent.info || null } : { connected: false };
});
ipcMain.handle('agent:messages', (_event, projectId) =>
  db.prepare('SELECT role,content,created_at FROM agent_messages WHERE project_id=? ORDER BY created_at ASC LIMIT 300').all(projectId));
ipcMain.handle('agent:start', async (_event, projectId) => {
  const project = getProject(projectId);
  if (agents.has(projectId)) return { connected: true, sessionId: agents.get(projectId).sessionId, info: agents.get(projectId).info };
  const agent = new AntigravityACP({ cwd: project.root });
  agent.on('notification', message => {
    if (message.method === 'session/request_permission') {
      const params = message.params || {}, options = Array.isArray(params.options) ? params.options : [];
      const tool = params.toolCall || {};
      const detail = [tool.title, tool.kind, tool.locations && JSON.stringify(tool.locations), tool.rawInput && JSON.stringify(tool.rawInput)]
        .filter(Boolean).join('\n\n').slice(0, 6000) || 'The agent requested permission to use a tool.';
      const buttons = options.map(option => option.name);
      const rejected = Math.max(0, options.findIndex(option => String(option.kind).startsWith('reject')));
      dialog.showMessageBox(win, {
        type: 'warning', title: 'Antigravity requests permission',
        message: 'Review this agent tool request before it continues.',
        detail, buttons: buttons.length ? buttons : ['Reject'],
        defaultId: rejected, cancelId: rejected, noLink: true
      }).then(({ response }) => {
        const choice = options[response];
        agent.respond(message.id, choice
          ? { outcome: { outcome: 'selected', optionId: choice.optionId } }
          : { outcome: { outcome: 'cancelled' } });
      }).catch(() => agent.respond(message.id, { outcome: { outcome: 'cancelled' } }));
      return;
    }
    if (message.method !== 'session/update') return;
    const update = message.params?.update || {}, type = update.sessionUpdate;
    if (type === 'agent_message_chunk' && typeof update.content?.text === 'string') {
      const text = update.content.text;
      if (!text) return;
      const messageId = update.messageId || agent.activeMessageId || (agent.activeMessageId = crypto.randomUUID());
      const sql = 'INSERT INTO agent_messages(id,project_id,provider_session_id,message_id,role,content,created_at) VALUES(?,?,?,?,?,?,?) ' +
        'ON CONFLICT(provider_session_id,message_id) DO UPDATE SET content=agent_messages.content || excluded.content';
      db.prepare(sql).run(crypto.randomUUID(), project.id, agent.sessionId, messageId, 'assistant', text, new Date().toISOString());
      win?.webContents.send('agent:event', { projectId: project.id, type: 'message', messageId, role: 'assistant', text });
    } else if (['tool_call', 'tool_call_update', 'plan', 'available_commands_update', 'current_mode_update'].includes(type)) {
      win?.webContents.send('agent:event', { projectId: project.id, type, update });
      if (type.startsWith('tool_call')) {
        db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
          .run(project.id, type, update.title || update.status || 'Agent tool event', new Date().toISOString());
      }
    }
  });
  agent.on('log', text => win?.webContents.send('agent:event', { projectId, type: 'log', text }));
  agent.on('exit', text => { agents.delete(projectId); win?.webContents.send('agent:event', { projectId, type: 'error', text }); });
  agent.on('error', error => win?.webContents.send('agent:event', { projectId, type: 'error', text: error.message }));
  try {
    await agent.start();
    agents.set(projectId, agent);
    const now = new Date().toISOString();
    db.prepare('INSERT INTO agent_sessions(id,project_id,provider_session_id,created_at,updated_at) VALUES(?,?,?,?,?)')
      .run(crypto.randomUUID(), projectId, agent.sessionId, now, now);
    db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
      .run(projectId, 'agent.connected', 'Antigravity ACP session connected', now);
    return { connected: true, sessionId: agent.sessionId, info: agent.info || null };
  } catch (error) {
    agent.stop();
    if (/auth|required|login/i.test(error.message)) throw new Error('Sign in to the official Antigravity CLI, then reconnect. For a personal Google account, run: agy acp --login');
    throw error;
  }
});
ipcMain.handle('agent:send', async (_event, { projectId, text, attachments = [] }) => {
  if (!Array.isArray(attachments)) throw new Error('Invalid attachment list.');
  if (typeof text !== 'string' || !text.trim() || text.length > 50000) throw new Error('Enter a message under 50,000 characters.');
  const project = getProject(projectId), agent = agents.get(projectId);
  if (!agent) throw new Error('Connect Antigravity for this project first.');
  const brain = db.prepare('SELECT content FROM project_brain WHERE project_id=?').get(projectId)?.content || '';
  const recent = db.prepare('SELECT role,content FROM agent_messages WHERE project_id=? ORDER BY created_at DESC LIMIT 8').all(projectId).reverse();
  const context = text.trimStart().startsWith('/') ? text : [
    brain ? 'SHARED PROJECT MEMORY (user maintained):\n' + brain : '',
    recent.length ? 'RECENT CONVERSATION HISTORY (context only):\n' + recent.map(item => item.role.toUpperCase() + ': ' + item.content.slice(0, 5000)).join('\n') : '',
    'CURRENT USER MESSAGE:\n' + text
  ].filter(Boolean).join('\n\n');
  const blocks = [], names = [];
  for (const item of attachments.slice(0, 10)) {
    const file = attachmentTokens.get(item?.id);
    if (!file) continue;
    attachmentTokens.delete(item.id);
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 25_000_000) throw new Error('An attachment exceeded the 25 MB limit.');
    const name = path.basename(file), mimeType = attachmentMime(file), uri = pathToFileURL(file).href;
    names.push(name);
    if (mimeType.startsWith('image/') && agent.capabilities.promptCapabilities?.image) {
      if (stat.size > 8_000_000) throw new Error('Images must be under 8 MB for this Antigravity model.');
      blocks.push({ type: 'image', mimeType, data: fs.readFileSync(file).toString('base64'), uri });
    } else if (agent.capabilities.promptCapabilities?.embeddedContext && stat.size <= 1_000_000 && mimeType.startsWith('text/')) {
      blocks.push({ type: 'resource', resource: { uri, mimeType, text: fs.readFileSync(file, 'utf8') } });
    } else {
      blocks.push({ type: 'resource_link', uri, name, mimeType, size: stat.size });
    }
  }
  const storedText = text + (names.length ? '\n\n[Attached: ' + names.join(', ') + ']' : '');
  const now = new Date().toISOString(), messageId = crypto.randomUUID();
  db.prepare('INSERT INTO agent_messages(id,project_id,provider_session_id,message_id,role,content,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(messageId, projectId, agent.sessionId, messageId, 'user', storedText, now);
  db.prepare('UPDATE agent_sessions SET updated_at=? WHERE project_id=? AND provider_session_id=?').run(now, projectId, agent.sessionId);
  agent.activeMessageId = null;
  try { return await agent.prompt(context, blocks); }
  catch (error) {
    db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'agent.error', error.message.slice(0, 500), new Date().toISOString());
    throw error;
  } finally { agent.activeMessageId = null; }
});
ipcMain.handle('agent:cancel', (_event, projectId) => { const agent = agents.get(projectId); if (!agent) return false; agent.cancel(); return true; });
ipcMain.handle('agent:disconnect', (_event, projectId) => { const agent = agents.get(projectId); if (!agent) return false; agent.stop(); agents.delete(projectId); return true; });

async function gitCommand(projectId, args) {
  const project = getProject(projectId);
  try {
    const { stdout } = await execFileAsync('git', args, { cwd: project.root, windowsHide: true, maxBuffer: 2_000_000, timeout: 30000 });
    return stdout;
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Git was not found. Install Git for Windows and restart AI Hub Codex.');
    throw new Error((error.stderr || error.message || 'Git command failed').trim().slice(0, 4000));
  }
}
ipcMain.handle('git:status', async (_event, projectId) => {
  const [branch, status, diff] = await Promise.all([
    gitCommand(projectId, ['branch', '--show-current']),
    gitCommand(projectId, ['status', '--short']),
    gitCommand(projectId, ['diff', '--stat', 'HEAD'])
  ]);
  return { branch: branch.trim() || '(detached HEAD)', status, diff };
});
ipcMain.handle('git:diff', async (_event, projectId) => gitCommand(projectId, ['diff', 'HEAD', '--']));
ipcMain.handle('git:commit', async (_event, { projectId, message }) => {
  if (typeof message !== 'string' || !message.trim() || message.trim().length > 200) throw new Error('Enter a commit message (up to 200 characters).');
  const project = getProject(projectId), status = await gitCommand(projectId, ['status', '--short']);
  if (!status.trim()) throw new Error('There are no changed files to commit.');
  const approval = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Commit project changes?', message: message.trim(),
    detail: 'All non-ignored changes in ' + project.root + ' will be staged and committed.\n\n' + status.slice(0, 5000),
    buttons: ['Commit changes', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (approval.response !== 0) return { cancelled: true };
  await gitCommand(projectId, ['add', '-A']);
  const output = await gitCommand(projectId, ['commit', '-m', message.trim()]);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'git.commit', 'Local commit created', new Date().toISOString());
  return { output: output.slice(0, 4000) };
});
ipcMain.handle('git:push', async (_event, projectId) => {
  const project = getProject(projectId);
  const remote = (await gitCommand(projectId, ['remote', 'get-url', 'origin'])).trim();
  const branch = (await gitCommand(projectId, ['branch', '--show-current'])).trim();
  if (!remote) throw new Error('No origin remote is configured.');
  if (!branch) throw new Error('Create or select a branch before pushing.');
  const approval = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Push branch to GitHub?', message: branch + ' → origin',
    detail: 'This sends committed work to the configured remote. Check the remote and branch before continuing.\n\n' + remote,
    buttons: ['Push branch', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (approval.response !== 0) return { cancelled: true };
  const output = await gitCommand(projectId, ['push', '-u', 'origin', branch]);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'git.push', 'Pushed current branch to origin', new Date().toISOString());
  return { output: output.slice(0, 4000) || 'Push completed.' };
});


function captureExpoQr(child, chunk) {
  if (!child.expoMode || child.expoQrUrl) return;
  child.expoBuffer = ((child.expoBuffer || '') + chunk.toString()).slice(-8000);
  const clean = child.expoBuffer.replace(/\x1b\[[0-9;]*m/g, '');
  const match = clean.match(/\b(?:exp|exps):\/\/[^\s"'<>]+/i);
  if (!match) return;
  const candidate = match[0].replace(/[),.;]+$/, '');
  try {
    const parsed = new URL(candidate);
    if (!['exp:', 'exps:'].includes(parsed.protocol) || !parsed.hostname) return;
  } catch { return; }
  child.expoQrUrl = candidate;
  QRCode.toDataURL(candidate, { width: 300, margin: 2, errorCorrectionLevel: 'M' })
    .then(dataUrl => {
      if (child.killed || child.exitCode !== null) return;
      win?.webContents.send('expo:qr', { projectId: child.projectId, url: candidate, dataUrl });
    })
    .catch(error => win?.webContents.send('agent:event', { projectId: child.projectId, type: 'error', text: 'Could not render Expo QR: ' + error.message }));
}

ipcMain.handle('terminal:run', async (_event, { projectId, command }) => {
  const project = getProject(projectId);
  if (typeof command !== 'string' || !command.trim() || command.length > 4000) throw new Error('Enter a command under 4,000 characters.');
  const approval = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Allow terminal command?', message: 'Review this command before it runs.',
    detail: 'Working directory: ' + project.root + '\n\n' + command,
    buttons: ['Run command', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (approval.response !== 0) return null;
  const id = crypto.randomUUID();
  const child = spawn(process.platform === 'win32' ? 'powershell.exe' : 'sh',
    process.platform === 'win32' ? ['-NoLogo', '-NoProfile', '-Command', command] : ['-lc', command],
    { cwd: project.root, windowsHide: true });
  child.projectId = projectId;
  child.expoMode = /(?:^|[;&|])\s*(?:npx\s+)?expo\s+start\b/i.test(command);
  running.set(id, child);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
    .run(projectId, 'terminal.started', 'Command started (text omitted to avoid storing secrets)', new Date().toISOString());
  child.stdout.on('data', chunk => { captureExpoQr(child, chunk); win?.webContents.send('terminal:data', { id, stream: 'stdout', text: chunk.toString() }); });
  child.stderr.on('data', chunk => win?.webContents.send('terminal:data', { id, stream: 'stderr', text: chunk.toString() }));
  child.on('close', code => { running.delete(id); win?.webContents.send('terminal:exit', { id, code }); });
  return { id };
});
ipcMain.handle('terminal:stop', (_event, id) => { const child = running.get(id); if (child) child.kill(); return !!child; });

ipcMain.handle('project:handoff', (_event, { projectId, content }) => {
  const project = getProject(projectId);
  if (typeof content !== 'string' || content.length > 100000) throw new Error('Handoff exceeds 100 KB.');
  const target = path.join(project.root, 'PROJECT_HANDOFF.md');
  fs.writeFileSync(target, content, 'utf8');
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'handoff.updated', 'PROJECT_HANDOFF.md updated', new Date().toISOString());
  return target;
});
ipcMain.handle('shell:open', (_event, target) => shell.openPath(target));
