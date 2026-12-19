const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');

let db, win;
const running = new Map();

function initDb() {
  const dir = path.join(app.getPath('userData'), 'workspace');
  fs.mkdirSync(dir, { recursive: true });
  db = new Database(path.join(dir, 'ai-hub.sqlite'));
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, root TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, kind TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_brain(project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, content TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL);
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
