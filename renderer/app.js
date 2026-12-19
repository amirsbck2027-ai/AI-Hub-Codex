const $ = id => document.getElementById(id);
let current = null;
let runId = null;
let agentBusy = false;
let currentDirectory = '';
let editorPath = null;
let editorSha = null;
let attachments = [];
const agentMessages = new Map();

async function refresh() {
  const projects = await window.hub.listProjects();
  $('projects').replaceChildren();
  if (!projects.length) $('projects').textContent = 'No projects yet';
  for (const project of projects) {
    const button = document.createElement('button');
    button.className = 'project' + (current?.id === project.id ? ' selected' : '');
    button.textContent = '▱  ' + project.name;
    button.onclick = () => openProject(project);
    button.oncontextmenu = async event => {
      event.preventDefault();
      const action = prompt('Project action: type rename or remove. Removing unlinks the project but keeps its folder.');
      if (action?.toLowerCase() === 'rename') {
        const name = prompt('New project label:', project.name);
        if (name?.trim()) {
          await window.hub.renameProject({ projectId: project.id, name });
          if (current?.id === project.id) {
            current.name = name.trim();
            $('title').textContent = current.name;
            $('projectName').textContent = current.name;
          }
          await refresh();
        }
      } else if (action?.toLowerCase() === 'remove' && confirm('Remove this project from AI Hub Codex? Its folder and files will remain on disk.')) {
        await window.hub.detachProject(project.id);
        if (current?.id === project.id) {
          current = null;
          $('workspace').classList.add('hidden');
          $('welcome').classList.remove('hidden');
          $('title').textContent = 'Welcome';
        }
        await refresh();
      }
    };
    $('projects').append(button);
  }
}

function addMessage(role, text, id = crypto.randomUUID()) {
  let article = agentMessages.get(id);
  if (!article) {
    article = document.createElement('article');
    article.className = 'message ' + role;
    const heading = document.createElement('b');
    heading.textContent = role === 'user' ? 'You' : 'Antigravity';
    const body = document.createElement('p');
    body.className = 'message-body';
    article.append(heading, body);
    $('messages').append(article);
    agentMessages.set(id, article);
  }
  article.querySelector('.message-body').textContent += text;
  $('messages').scrollTop = $('messages').scrollHeight;
}

function setAgentStatus(connected, info) {
  $('agentStatus').textContent = connected ? 'Connected' + (info?.title ? ' · ' + info.title : '') : 'Antigravity disconnected';
  $('connectAgent').textContent = connected ? 'Disconnect' : 'Connect Antigravity';
  $('cancelAgent').classList.toggle('hidden', !agentBusy);
}

async function openProject(project) {
  current = project;
  agentMessages.clear();
  attachments = [];
  $('attachmentList').replaceChildren();
  $('title').textContent = project.name;
  $('projectName').textContent = project.name;
  $('welcome').classList.add('hidden');
  $('workspace').classList.remove('hidden');
  $('terminal').classList.add('hidden');
  $('gitPanel').classList.add('hidden');
  $('filePanel').classList.add('hidden');
  $('editorPanel').classList.add('hidden');
  $('messages').replaceChildren();
  const [savedMessages, status] = await Promise.all([
    window.hub.getAgentMessages(project.id),
    window.hub.getAgentStatus(project.id)
  ]);
  for (const item of savedMessages) addMessage(item.role, item.content);
  setAgentStatus(status.connected, status.info);
  await refresh();
}

async function addProject() {
  const project = await window.hub.createProject();
  if (project) await openProject(project);
}

$('addProject').onclick = addProject;
$('start').onclick = addProject;

$('terminalTab').onclick = () => {
  if (!current) return alert('Open a project first');
  $('gitPanel').classList.add('hidden');
  $('filePanel').classList.add('hidden');
  $('terminal').classList.remove('hidden');
};
$('stopTerminal').onclick = async () => {
  if (runId) await window.hub.stopCommand(runId);
};
$('expoStart').onclick = () => {
  if (!current) return;
  $('terminal').classList.remove('hidden');
  $('command').value = 'npx expo start';
  $('termForm').requestSubmit();
};
$('termForm').onsubmit = async event => {
  event.preventDefault();
  const command = $('command').value.trim();
  if (!command || !current) return;
  $('output').textContent += '\n$ ' + command + '\n';
  $('command').value = '';
  try {
    const result = await window.hub.runCommand({ projectId: current.id, command });
    if (!result) $('output').textContent += '[cancelled]\n';
    else runId = result.id;
  } catch (error) {
    $('output').textContent += String(error) + '\n';
  }
};
window.hub.onTerminalData(data => {
  if (data.id === runId) {
    $('output').textContent += data.text;
    $('output').scrollTop = $('output').scrollHeight;
  }
});
window.hub.onTerminalExit(data => {
  if (data.id === runId) {
    $('output').textContent += '\n[process exited: ' + data.code + ']\n';
    runId = null;
  }
});

async function refreshGit() {
  if (!current) return;
  $('gitStatusOutput').textContent = 'Loading Git status…';
  try {
    const info = await window.hub.gitStatus(current.id);
    $('gitBranch').textContent = info.branch;
    $('gitStatusOutput').textContent = (info.status || 'Working tree clean.') + (info.diff ? '\n\n' + info.diff : '');
  } catch (error) { $('gitStatusOutput').textContent = error.message; }
}
$('gitTab').onclick = async () => {
  if (!current) return alert('Open a project first');
  $('terminal').classList.add('hidden');
  $('filePanel').classList.add('hidden');
  $('gitPanel').classList.remove('hidden');
  await refreshGit();
};
$('refreshGit').onclick = refreshGit;
$('showDiff').onclick = async () => {
  if (!current) return;
  try {
    $('gitDiffOutput').textContent = await window.hub.gitDiff(current.id) || 'No changes.';
    $('gitDiffOutput').classList.toggle('hidden');
  } catch (error) {
    $('gitDiffOutput').textContent = error.message;
    $('gitDiffOutput').classList.remove('hidden');
  }
};
$('commitGit').onclick = async () => {
  if (!current) return;
  try {
    const result = await window.hub.gitCommit({ projectId: current.id, message: $('commitMessage').value });
    if (result.output) $('gitStatusOutput').textContent = result.output;
    $('commitMessage').value = '';
    await refreshGit();
  } catch (error) { $('gitStatusOutput').textContent = error.message; }
};
$('pushGit').onclick = async () => {
  if (!current) return;
  try {
    const result = await window.hub.gitPush(current.id);
    if (result.output) $('gitStatusOutput').textContent = result.output;
    await refreshGit();
  } catch (error) { $('gitStatusOutput').textContent = error.message; }
};

$('connectAgent').onclick = async () => {
  if (!current) return;
  if ((await window.hub.getAgentStatus(current.id)).connected) {
    await window.hub.disconnectAgent(current.id);
    setAgentStatus(false);
    return;
  }
  $('connectAgent').disabled = true;
  $('agentStatus').textContent = 'Starting Antigravity ACP…';
  try {
    const result = await window.hub.startAgent(current.id);
    setAgentStatus(result.connected, result.info);
  } catch (error) {
    setAgentStatus(false);
    $('agentStatus').textContent = error.message;
  } finally { $('connectAgent').disabled = false; }
};
$('cancelAgent').onclick = async () => {
  if (current) await window.hub.cancelAgent(current.id);
  $('agentStatus').textContent = 'Cancellation requested…';
};

async function refreshFiles() {
  const files = await window.hub.listProjectFiles({ projectId: current.id, directory: currentDirectory });
  $('fileList').replaceChildren();
  $('fileLocation').textContent = currentDirectory || 'Project files';
  for (const file of files) {
    const row = document.createElement('button');
    row.className = 'file';
    row.textContent = (file.blocked ? '🔒 ' : file.directory ? '▸　' : '　　') + file.name;
    row.disabled = file.blocked;
    row.onclick = () => file.directory ? (currentDirectory = file.path, refreshFiles()) : openEditor(file);
    $('fileList').append(row);
  }
}
async function openEditor(file) {
  try {
    const result = await window.hub.readProjectFile({ projectId: current.id, relativePath: file.path });
    editorPath = file.path;
    editorSha = result.sha;
    $('editorTitle').textContent = file.path;
    $('editor').value = result.content;
    $('editorStatus').textContent = 'Opened from the selected project folder.';
    $('editorPanel').classList.remove('hidden');
    $('editor').focus();
  } catch (error) {
    $('editorStatus').textContent = error.message;
    $('editorPanel').classList.remove('hidden');
  }
}
$('files').onclick = async () => {
  if (!current) return;
  currentDirectory = '';
  $('gitPanel').classList.add('hidden');
  $('terminal').classList.add('hidden');
  $('editorPanel').classList.add('hidden');
  await refreshFiles();
  $('filePanel').classList.remove('hidden');
};
$('backFiles').onclick = () => {
  currentDirectory = currentDirectory.split('/').slice(0, -1).join('/');
  refreshFiles();
};
$('closeFiles').onclick = () => $('filePanel').classList.add('hidden');
$('closeEditor').onclick = () => $('editorPanel').classList.add('hidden');
$('saveFile').onclick = async () => {
  if (!current || !editorPath || !editorSha) return;
  $('saveFile').disabled = true;
  try {
    const result = await window.hub.writeProjectFile({
      projectId: current.id, relativePath: editorPath, content: $('editor').value, expectedSha: editorSha
    });
    editorSha = result.sha;
    $('editorStatus').textContent = 'Saved at ' + new Date().toLocaleTimeString();
  } catch (error) { $('editorStatus').textContent = error.message; }
  finally { $('saveFile').disabled = false; }
};
$('editor').addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    $('saveFile').click();
  }
});

$('attachFiles').onclick = async () => {
  if (!current) return;
  try {
    attachments.push(...await window.hub.chooseAttachments(current.id));
    $('attachmentList').replaceChildren();
    for (const item of attachments) {
      const chip = document.createElement('button');
      chip.className = 'attachment-chip';
      chip.textContent = item.name + ' ×';
      chip.title = Math.round(item.size / 1024) + ' KB · ' + item.mimeType;
      chip.onclick = () => {
        attachments = attachments.filter(entry => entry.id !== item.id);
        chip.remove();
      };
      $('attachmentList').append(chip);
    }
  } catch (error) { $('agentStatus').textContent = error.message; }
};
$('brain').onclick = async () => {
  if (!current) return;
  const saved = await window.hub.getBrain(current.id);
  const content = prompt('Project brain — decisions, constraints, architecture and next steps.', saved.content || '');
  if (content === null) return;
  const result = await window.hub.saveBrain({ projectId: current.id, content });
  $('brainStatus').textContent = 'Saved ' + new Date(result.updated_at).toLocaleTimeString();
};
$('handoff').onclick = async () => {
  if (!current) return;
  const brain = await window.hub.getBrain(current.id);
  const activity = await window.hub.getActivity(current.id);
  const body = '# Project handoff\n\n## Project\n' + current.name +
    '\n\n## Persistent project brain\n' + (brain.content || '_No project brain recorded yet._') +
    '\n\n## Recent activity\n' +
    (activity.length ? activity.map(item => '- ' + item.created_at + ' — ' + item.kind + ': ' + item.detail).join('\n') : '_No activity recorded._') +
    '\n\n## Provider status\nAntigravity ACP connects through the official local CLI.\n';
  alert('Handoff saved to ' + await window.hub.saveHandoff({ projectId: current.id, content: body }));
};

window.hub.onAgentEvent(event => {
  if (event.projectId !== current?.id) return;
  if (event.type === 'message' && event.role === 'assistant') addMessage('assistant', event.text, event.messageId);
  else if (event.type === 'tool_call') {
    const tool = event.update;
    addMessage('assistant', '\n[Tool] ' + (tool.title || tool.kind || 'Agent tool') + ' — ' + (tool.status || 'pending') + '\n');
  } else if (event.type === 'tool_call_update') {
    addMessage('assistant', '[Tool status] ' + (event.update.status || 'updated') + '\n');
  } else if (event.type === 'error') {
    addMessage('assistant', '\n[Agent error] ' + event.text + '\n');
    setAgentStatus(false);
  }
});

async function sendMessage() {
  const text = $('prompt').value.trim();
  if (!text || !current || agentBusy) return;
  if (!(await window.hub.getAgentStatus(current.id)).connected) {
    $('agentStatus').textContent = 'Connect Antigravity first';
    return;
  }
  const selectedAttachments = attachments.slice();
  attachments = [];
  $('attachmentList').replaceChildren();
  $('prompt').value = '';
  const shownText = text + (selectedAttachments.length ? '\n[Attached: ' + selectedAttachments.map(item => item.name).join(', ') + ']' : '');
  addMessage('user', shownText);
  agentBusy = true;
  $('send').disabled = true;
  $('cancelAgent').classList.remove('hidden');
  $('agentStatus').textContent = 'Agent is working…';
  try {
    const result = await window.hub.sendAgentMessage({ projectId: current.id, text, attachments: selectedAttachments });
    $('agentStatus').textContent = result.stopReason ? 'Turn ended · ' + result.stopReason : 'Turn ended';
  } catch (error) {
    addMessage('assistant', '\n[Request failed] ' + error.message + '\n');
    $('agentStatus').textContent = error.message;
  } finally {
    agentBusy = false;
    $('send').disabled = false;
    $('cancelAgent').classList.add('hidden');
  }
}

$('send').onclick = sendMessage;
$('prompt').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    sendMessage();
  }
};
refresh();

window.hub.onExpoQr(data => {
  if (!current || data.projectId !== current.id) return;
  $('expoQr').src = data.dataUrl;
  $('expoUrl').textContent = data.url;
  $('qrPanel').hidden = false;
});
$('closeQr').onclick = () => { $('qrPanel').hidden = true; };
