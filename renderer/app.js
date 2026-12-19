const $ = id => document.getElementById(id);
let current = null, runId = null;

async function refresh() {
  const list = await window.hub.listProjects();
  $('projects').replaceChildren();
  if (!list.length) $('projects').textContent = 'No projects yet';
  for (const project of list) {
    const button = document.createElement('button');
    button.className = 'project' + (current?.id === project.id ? ' selected' : '');
    button.textContent = '▱  ' + project.name;
    button.onclick = () => open(project);
    $('projects').append(button);
  }
}
async function open(project) {
  current = project;
  $('title').textContent = project.name;
  $('projectName').textContent = project.name;
  $('welcome').classList.add('hidden');
  $('workspace').classList.remove('hidden');
  $('terminal').classList.add('hidden');
  $('filePanel').classList.add('hidden');
  await refresh();
}
async function add() {
  const project = await window.hub.createProject();
  if (project) open(project);
}

$('addProject').onclick = add;
$('start').onclick = add;
$('terminalTab').onclick = () => {
  if (!current) return alert('Open a project first');
  $('terminal').classList.remove('hidden');
  $('filePanel').classList.add('hidden');
};
$('files').onclick = async () => {
  if (!current) return;
  const files = await window.hub.listFiles(current.root);
  $('fileList').replaceChildren();
  for (const file of files) {
    const row = document.createElement('div');
    row.className = 'file';
    row.textContent = (file.directory ? '▸　' : '　　') + file.name;
    $('fileList').append(row);
  }
  $('filePanel').classList.remove('hidden');
};
$('closeFiles').onclick = () => $('filePanel').classList.add('hidden');
$('brain').onclick = async () => {
  if (!current) return;
  const saved = await window.hub.getBrain(current.id);
  const value = prompt('Project brain — decisions, constraints, architecture and next steps. Saved locally for every future session.', saved.content || '');
  if (value === null) return;
  const result = await window.hub.saveBrain({ projectId: current.id, content: value });
  $('brainStatus').textContent = 'Saved ' + new Date(result.updated_at).toLocaleTimeString();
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
$('handoff').onclick = async () => {
  if (!current) return;
  const brain = await window.hub.getBrain(current.id);
  const activity = await window.hub.getActivity(current.id);
  const body = '# Project handoff\n\n## Project\n' + current.name + '\n\n## Persistent project brain\n' +
    (brain.content || '_No project brain recorded yet._') + '\n\n## Recent activity\n' +
    (activity.length ? activity.map(item => '- ' + item.created_at + ' — ' + item.kind + ': ' + item.detail).join('\n') : '_No activity recorded._') +
    '\n\n## Provider status\nAI provider integration is not connected in this build. No agent work is represented as completed.\n';
  alert('Handoff saved to ' + await window.hub.saveHandoff({ projectId: current.id, content: body }));
};
$('send').onclick = () => {
  if (!$('prompt').value.trim()) return;
  const article = document.createElement('article');
  const title = document.createElement('b');
  title.textContent = 'AI provider not connected';
  const message = document.createElement('p');
  message.textContent = 'Your message was not sent. This build has no Gemini, Antigravity or Codex subscription adapter yet; no response has been fabricated.';
  article.append(title, message);
  $('messages').append(article);
  $('prompt').value = '';
};
$('prompt').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    $('send').click();
  }
};
refresh();
