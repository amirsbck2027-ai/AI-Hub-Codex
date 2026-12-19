const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('hub', {
  listProjects: () => ipcRenderer.invoke('projects:list'),
  createProject: () => ipcRenderer.invoke('projects:create'),
  listFiles: root => ipcRenderer.invoke('files:list', root),\n  listProjectFiles: value => ipcRenderer.invoke('files:list-project', value),\n  readProjectFile: value => ipcRenderer.invoke('files:read', value),\n  writeProjectFile: value => ipcRenderer.invoke('files:write', value),\n  gitStatus: projectId => ipcRenderer.invoke('git:status', projectId),\n  gitDiff: projectId => ipcRenderer.invoke('git:diff', projectId),\n  gitCommit: value => ipcRenderer.invoke('git:commit', value),\n  gitPush: projectId => ipcRenderer.invoke('git:push', projectId),
  getBrain: projectId => ipcRenderer.invoke('project:brain:get', projectId),
  saveBrain: value => ipcRenderer.invoke('project:brain:save', value),
  getActivity: projectId => ipcRenderer.invoke('project:activity', projectId),\n  startAgent: projectId => ipcRenderer.invoke('agent:start', projectId),\n  sendAgentMessage: value => ipcRenderer.invoke('agent:send', value),\n  cancelAgent: projectId => ipcRenderer.invoke('agent:cancel', projectId),\n  disconnectAgent: projectId => ipcRenderer.invoke('agent:disconnect', projectId),\n  getAgentMessages: projectId => ipcRenderer.invoke('agent:messages', projectId),\n  getAgentStatus: projectId => ipcRenderer.invoke('agent:status', projectId),
  runCommand: value => ipcRenderer.invoke('terminal:run', value),
  stopCommand: id => ipcRenderer.invoke('terminal:stop', id),
  saveHandoff: value => ipcRenderer.invoke('project:handoff', value),
  openPath: path => ipcRenderer.invoke('shell:open', path),
  onTerminalData: callback => ipcRenderer.on('terminal:data', (_event, data) => callback(data)),
  onTerminalExit: callback => ipcRenderer.on('terminal:exit', (_event, data) => callback(data)),\n  onAgentEvent: callback => ipcRenderer.on('agent:event', (_event, data) => callback(data))
});