const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');\nconst { pathToFileURL } = require('node:url');
const execFileAsync = promisify(execFile);
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { AntigravityACP } = require('./agent/antigravity-acp');

let db, win;
const running = new Map();
const agents = new Map();\nconst attachmentTokens = new Map();

function initDb() {
  const dir = path.join(app.getPath('userData'), 'workspace');
  fs.mkdirSync(dir, { recursive: true });
  db = new Database(path.join(dir, 'ai-hub.sqlite'));
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, kind TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_brain(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, content TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_sessions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, provider_session_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS agent_messages(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, provider_session_id TEXT NOT NULL, message_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(provider_session_id,message_id));
  `);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 940, minWidth: 900, minHeight: 620,
    backgroundColor: '#111214', title: 'AI Hub Codex',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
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
  const root = result.filePaths[0], name = path.basename(root), id = crypto.randomUUID(), now = new Date().toISOString();
  db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(id, name, root, now);
  db.prepare('INSERT INTO project_brain(project_id,content,updated_at) VALUES(?,?,?)').run(id, '', now);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(id, 'project.created', root, now);
  return { id, name, root, created_at: now };
});
ipcMain.handle('files:list', (_event, root) => {
  if (!root || !fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter(item => !item.name.startsWith('.')).slice(0, 200).map(item => ({ name: item.name, directory: item.isDirectory() }));
});
function projectPath(project, relativePath) {
  if (!relativePath || typeof relativePath !== 'string' || path.isAbsolute(relativePath)) throw new Error('Choose a project-relative path.');
  const root = fs.realpathSync(project.root);
  const target = path.resolve(root, relativePath);
  if (!target.startsWith(root + path.sep)) throw new Error('Path must stay inside the selected project.');
  const real = fs.realpathSync(target);
  if (!real.startsWith(root + path.sep)) throw new Error('Project symlinks cannot expose files outside the selected folder.');
  return { root, target: real };
}
ipcMain.handle('files:list-project', (_event, { projectId, directory = '' }) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const root = fs.realpathSync(project.root);
  let folder = root;
  if (directory) folder = projectPath(project, directory).target;
  if (!fs.statSync(folder).isDirectory()) throw new Error('Folder not found.');
  return fs.readdirSync(folder, { withFileTypes: true })
    .filter(entry => !entry.name.startsWith('.') && !['node_modules', 'dist', 'build'].includes(entry.name))
    .slice(0, 300)
    .map(entry => {
      const relativePath = path.posix.join(directory.replace(/\\\\/g, '/'), entry.name);
      if (entry.isSymbolicLink()) return { name: entry.name, path: relativePath, directory: false, blocked: true };
      return { name: entry.name, path: relativePath, directory: entry.isDirectory(), blocked: false };
    });
});
ipcMain.handle('files:read', (_event, { projectId, relativePath }) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const { target } = projectPath(project, relativePath);
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > 2_000_000) throw new Error('Only text files under 2 MB can be opened in the editor.');
  const content = fs.readFileSync(target, 'utf8');
  if (content.includes(String.fromCharCode(0))) throw new Error('This file appears to be binary.');
  return { content, sha: crypto.createHash('sha256').update(content).digest('hex') };
});
ipcMain.handle('files:write', (_event, { projectId, relativePath, content, expectedSha }) => {
  if (typeof content !== 'string' || content.length > 2_000_000) throw new Error('File content exceeds the 2 MB editor limit.');
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const { target } = projectPath(project, relativePath);
  if (!fs.statSync(target).isFile()) throw new Error('Only existing files can be edited.');
  const current = fs.readFileSync(target, 'utf8');
  const currentSha = crypto.createHash('sha256').update(current).digest('hex');
  if (currentSha !== expectedSha) throw new Error('This file changed on disk. Reopen it before saving to prevent overwriting newer work.');
  const temporary = target + '.aihub-' + crypto.randomUUID() + '.tmp';
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, target);
  const now = new Date().toISOString();
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
    .run(projectId, 'file.edited', path.relative(project.root, target), now);
  return { sha: crypto.createHash('sha256').update(content).digest('hex') };
});

ipcMain.handle('project:brain:get', (_event, projectId) => {
  const project = db.prepare('SELECT id FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  return db.prepare('SELECT content,updated_at FROM project_brain WHERE project_id=?').get(projectId) || { content: '', updated_at: null };
});
ipcMain.handle('project:brain:save', (_event, { projectId, content }) => {
  if (typeof content !== 'string' || content.length > 100000) throw new Error('Project brain must be text under 100 KB');
  const project = db.prepare('SELECT id FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const now = new Date().toISOString();
  db.prepare('INSERT INTO project_brain(project_id,content,updated_at) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET content=excluded.content,updated_at=excluded.updated_at').run(projectId, content, now);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'brain.updated', 'Project brain saved', now);
  return { updated_at: now };
});
ipcMain.handle('project:activity', (_event, projectId) => db.prepare('SELECT kind,detail,created_at FROM activity WHERE project_id=? ORDER BY id DESC LIMIT 50').all(projectId));

const attachmentMime = file => {
  const ext = path.extname(file).toLowerCase();
  return ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json', '.js': 'text/javascript', '.ts': 'text/typescript', '.tsx': 'text/typescript', '.jsx': 'text/javascript', '.py': 'text/x-python', '.html': 'text/html', '.css': 'text/css', '.csv': 'text/csv' })[ext] || 'application/octet-stream';
};
ipcMain.handle('agent:attachments:choose', async (_event, projectId) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const result = await dialog.showOpenDialog(win, {
    title: 'Attach files to this agent message',
    defaultPath: project.root,
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Supported files', extensions: ['png','jpg','jpeg','gif','webp','pdf','txt','md','json','js','ts','tsx','jsx','py','html','css','csv'] }]
  });
  if (result.canceled) return [];
  if (result.filePaths.length > 10) throw new Error('Attach up to 10 files at a time.');
  let total = 0;
  return result.filePaths.map(file => {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 25_000_000) throw new Error('Each attachment must be a file under 25 MB.');
    total += stat.size;
    if (total > 30_000_000) throw new Error('The selected attachments exceed 30 MB total.');
    const id = crypto.randomUUID();
    attachmentTokens.set(id, file);
    return { id, name: path.basename(file), size: stat.size, mimeType: attachmentMime(file) };
  });
});

ipcMain.handle('agent:status', (_event, projectId) => { const agent = agents.get(projectId); return agent ? { connected: true, info: agent.info || null } : { connected: false }; });
ipcMain.handle('agent:messages', (_event, projectId) =>
  db.prepare('SELECT role,content,created_at FROM agent_messages WHERE project_id=? ORDER BY created_at ASC LIMIT 300').all(projectId));

ipcMain.handle('agent:start', async (_event, projectId) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  if (agents.has(projectId)) return { connected: true, sessionId: agents.get(projectId).sessionId };
  const agent = new AntigravityACP({ cwd: project.root });
  agent.on('notification', message => {
    if (message.method === 'session/request_permission') {
      const params = message.params || {};
      const options = Array.isArray(params.options) ? params.options : [];
      const details = params.toolCall || {};
      const description = [details.title, details.kind, details.locations && JSON.stringify(details.locations), details.rawInput && JSON.stringify(details.rawInput)]
        .filter(Boolean).join('\n\n').slice(0, 6000) || 'The agent requested permission to use a tool.';
      const buttons = options.map(option => option.name);
      const rejectAt = Math.max(0, options.findIndex(option => String(option.kind).startsWith('reject')));
      dialog.showMessageBox(win, {
        type: 'warning', title: 'Antigravity requests permission',
        message: 'Review this agent tool request before it continues.',
        detail: description, buttons: buttons.length ? buttons : ['Reject'],
        defaultId: rejectAt, cancelId: rejectAt, noLink: true
      }).then(({ response }) => {
        const selected = options[response];
        agent.respond(message.id, selected
          ? { outcome: { outcome: 'selected', optionId: selected.optionId } }
          : { outcome: { outcome: 'cancelled' } });
      }).catch(() => agent.respond(message.id, { outcome: { outcome: 'cancelled' } }));
      return;
    }
    if (message.method !== 'session/update') return;
    const update = message.params?.update || {};
    const type = update.sessionUpdate;
    if (type === 'user_message_chunk' || type === 'agent_message_chunk') {
      const role = type === 'user_message_chunk' ? 'user' : 'assistant';
      const text = update.content?.text;
      if (typeof text === 'string' && text) {
        const messageId = update.messageId || crypto.randomUUID();
        const sql = 'INSERT INTO agent_messages(id,project_id,provider_session_id,message_id,role,content,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(provider_session_id,message_id) DO UPDATE SET content=agent_messages.content || excluded.content';
        db.prepare(sql).run(crypto.randomUUID(), projectId, agent.sessionId, messageId, role, text, new Date().toISOString());
        win?.webContents.send('agent:event', { projectId, type: 'message', messageId, role, text });
      }
    } else if (['tool_call', 'tool_call_update', 'plan', 'available_commands_update', 'current_mode_update'].includes(type)) {
      win?.webContents.send('agent:event', { projectId, type, update });
      if (type.startsWith('tool_call')) {
        db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
          .run(projectId, type, update.title || update.status || 'Agent tool event', new Date().toISOString());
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
    throw error;
  }
});

ipcMain.handle('agent:send', async (_event, { projectId, text, attachments = [] }) => {
  if (typeof text !== 'string' || !text.trim() || text.length > 50000) throw new Error('Enter a message under 50,000 characters.');
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  const agent = agents.get(projectId);
  if (!project || !agent) throw new Error('Connect Antigravity for this project first.');
  const brain = db.prepare('SELECT content FROM project_brain WHERE project_id=?').get(projectId)?.content || '';
  const recent = db.prepare('SELECT role,content FROM agent_messages WHERE project_id=? ORDER BY created_at DESC LIMIT 12').all(projectId).reverse();
  const context = [
    brain ? 'SHARED PROJECT MEMORY (user maintained):\n' + brain : '',
    recent.length ? 'RECENT CONVERSATION HISTORY (context only):\n' + recent.map(item => item.role.toUpperCase() + ': ' + item.content).join('\n') : '',
    'CURRENT USER MESSAGE:\n' + text
  ].filter(Boolean).join('\n\n');
  const now = new Date().toISOString();
  const userId = crypto.randomUUID();
  db.prepare('INSERT INTO agent_messages(id,project_id,provider_session_id,message_id,role,content,created_at) VALUES(?,?,?,?,?,?,?)')
    .run(userId, projectId, agent.sessionId, userId, 'user', storedText, now);
  db.prepare('UPDATE agent_sessions SET updated_at=? WHERE project_id=? AND provider_session_id=?').run(now, projectId, agent.sessionId);
  try { return await agent.prompt(context, blocks); }
  catch (error) {
    db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
      .run(projectId, 'agent.error', error.message.slice(0, 500), new Date().toISOString());
    throw error;
  }
});
ipcMain.handle('agent:cancel', (_event, projectId) => { const agent = agents.get(projectId); if (!agent) return false; agent.cancel(); return true; });
ipcMain.handle('agent:disconnect', (_event, projectId) => { const agent = agents.get(projectId); if (!agent) return false; agent.stop(); agents.delete(projectId); return true; });

async function gitCommand(projectId, args) {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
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
  if (typeof message !== 'string' || !message.trim() || message.length > 200) throw new Error('Enter a commit message (up to 200 characters).');
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const status = await gitCommand(projectId, ['status', '--short']);
  if (!status.trim()) throw new Error('There are no changed files to commit.');
  const approval = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Commit project changes?',
    message: message.trim(),
    detail: 'All non-ignored changes in ' + project.root + ' will be staged and committed.\\n\\n' + status.slice(0, 5000),
    buttons: ['Commit changes', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (approval.response !== 0) return { cancelled: true };
  await gitCommand(projectId, ['add', '-A']);
  const result = await gitCommand(projectId, ['commit', '-m', message.trim()]);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
    .run(projectId, 'git.commit', 'Local commit created', new Date().toISOString());
  return { output: result.slice(0, 4000) };
});
ipcMain.handle('git:push', async (_event, projectId) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const remote = await gitCommand(projectId, ['remote', 'get-url', 'origin']);
  if (!remote.trim()) throw new Error('No origin remote is configured.');
  const branch = (await gitCommand(projectId, ['branch', '--show-current'])).trim();
  if (!branch) throw new Error('Create or select a branch before pushing.');
  const approval = await dialog.showMessageBox(win, {
    type: 'warning', title: 'Push branch to GitHub?',
    message: branch + ' → origin',
    detail: 'This sends your committed work to the configured remote. Check the remote and branch before continuing.\\n\\n' + remote.trim(),
    buttons: ['Push branch', 'Cancel'], defaultId: 1, cancelId: 1, noLink: true
  });
  if (approval.response !== 0) return { cancelled: true };
  const output = await gitCommand(projectId, ['push', '-u', 'origin', branch]);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
    .run(projectId, 'git.push', 'Pushed current branch to origin', new Date().toISOString());
  return { output: output.slice(0, 4000) || 'Push completed.' };
});

ipcMain.handle('terminal:run', async (_event, { projectId, command }) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  if (typeof command !== 'string' || !command.trim() || command.length > 4000) throw new Error('Enter a command under 4,000 characters');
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
  running.set(id, child);
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'terminal.started', 'Command started (text omitted to avoid storing secrets)', new Date().toISOString());
  child.stdout.on('data', chunk => win?.webContents.send('terminal:data', { id, stream: 'stdout', text: chunk.toString() }));
  child.stderr.on('data', chunk => win?.webContents.send('terminal:data', { id, stream: 'stderr', text: chunk.toString() }));
  child.on('close', code => { running.delete(id); win?.webContents.send('terminal:exit', { id, code }); });
  return { id };
});
ipcMain.handle('terminal:stop', (_event, id) => { const child = running.get(id); if (child) child.kill(); return !!child; });
ipcMain.handle('project:handoff', (_event, { projectId, content }) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);
  if (!project) throw new Error('Project not found');
  const target = path.join(project.root, 'PROJECT_HANDOFF.md');
  fs.writeFileSync(target, content, 'utf8');
  db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId, 'handoff.updated', target, new Date().toISOString());
  return target;
});
ipcMain.handle('shell:open', (_event, target) => shell.openPath(target));
