const {app,BrowserWindow,ipcMain,dialog,shell}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const {spawn}=require('node:child_process');
const crypto=require('node:crypto');
const Database=require('better-sqlite3');
let db,win; const running=new Map();
function initDb(){const dir=path.join(app.getPath('userData'),'workspace');fs.mkdirSync(dir,{recursive:true});db=new Database(path.join(dir,'ai-hub.sqlite'));db.pragma('journal_mode = WAL');db.exec("CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,name TEXT NOT NULL,root TEXT,created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY AUTOINCREMENT,project_id TEXT,kind TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL);");}
function createWindow(){win=new BrowserWindow({width:1440,height:940,minWidth:900,minHeight:620,backgroundColor:'#111214',title:'AI Hub Codex',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});win.loadFile(path.join(__dirname,'renderer','index.html'));}
app.whenReady().then(()=>{initDb();createWindow();app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)createWindow()})});
app.on('window-all-closed',()=>{for(const p of running.values())p.kill();if(process.platform!=='darwin')app.quit()});
ipcMain.handle('projects:list',()=>db.prepare('SELECT * FROM projects ORDER BY created_at DESC').all());
ipcMain.handle('projects:create',async()=>{const p=await dialog.showOpenDialog(win,{properties:['openDirectory','createDirectory']});if(p.canceled||!p.filePaths[0])return null;const root=p.filePaths[0],name=path.basename(root),id=crypto.randomUUID(),now=new Date().toISOString();db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(id,name,root,now);db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(id,'project.created',root,now);return{id,name,root}});
ipcMain.handle('files:list',(_e,root)=>{if(!root||!fs.existsSync(root))return[];return fs.readdirSync(root,{withFileTypes:true}).filter(x=>!x.name.startsWith('.')).slice(0,200).map(x=>({name:x.name,directory:x.isDirectory()}))});
ipcMain.handle('terminal:run',(_e,{projectId,command})=>{const p=db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);if(!p)throw Error('Project not found');const id=crypto.randomUUID(),child=spawn(process.platform==='win32'?'powershell.exe':'sh',process.platform==='win32'?['-NoLogo','-NoProfile','-Command',command]:['-lc',command],{cwd:p.root,windowsHide:true});running.set(id,child);child.stdout.on('data',x=>win?.webContents.send('terminal:data',{id,stream:'stdout',text:x.toString()}));child.stderr.on('data',x=>win?.webContents.send('terminal:data',{id,stream:'stderr',text:x.toString()}));child.on('close',code=>{running.delete(id);win?.webContents.send('terminal:exit',{id,code})});return{id}});
ipcMain.handle('terminal:stop',(_e,id)=>{const p=running.get(id);if(p)p.kill();return!!p});
ipcMain.handle('project:handoff',(_e,{projectId,content})=>{const p=db.prepare('SELECT * FROM projects WHERE id=?').get(projectId);if(!p)throw Error('Project not found');const target=path.join(p.root,'PROJECT_HANDOFF.md');fs.writeFileSync(target,content,'utf8');db.prepare('INSERT INTO activity(project_id,kind,detail,created_at) VALUES(?,?,?,?)').run(projectId,'handoff.updated',target,new Date().toISOString());return target});
ipcMain.handle('shell:open',(_e,target)=>shell.openPath(target));
