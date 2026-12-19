# AI Hub Codex

Local-first Windows desktop workspace. The workspace owns projects, project memory, handoffs, and activity; AI providers are optional workers behind explicit integrations.

## Implemented

- Electron desktop shell with context isolation, sandboxing, and a narrow preload bridge.
- SQLite project registry, project brain, and activity log stored in the app's user data folder.
- Choose a local project folder and browse its top-level files.
- Edit and persist project-specific notes for decisions, constraints, architecture, and next steps.
- Generate `PROJECT_HANDOFF.md` from saved project memory and recent activity.
- Run a shell command in the selected project after an operating-system confirmation prompt.
- The UI does not fabricate provider responses or account status.

## Run locally

Requires Node.js 20+ and npm.

```powershell
npm install
npm start
```

## Current limitations

This is an early usable foundation, not the complete master specification. Gemini consumer subscription access, Antigravity runtime access, Codex account integrations, account management, secure credential storage, agent conversations, project file editing, PTY terminal, Git/GitHub operations, browser automation, Expo/QR workflows, image generation, attachments, installer, and automated integration testing are not yet implemented. The application does not claim these capabilities work.

Consumer Google AI subscriptions do not automatically provide Gemini API access. Provider adapters must use documented, permitted authentication and must report unsupported capabilities honestly. Never store provider secrets in SQLite, localStorage, project files, or logs.

## Data and security

- Workspace data lives in Electron's per-user application data directory.
- Project brain content is capped at 100 KB and scoped by project ID.
- Shell commands execute with the current Windows user's permissions, in the selected project directory. Each command now requires explicit confirmation. Commands can still access files and resources permitted to that user; run only commands you trust.
- Use the built-in handoff export to create a portable Markdown context file inside a project.

See [docs/ROADMAP.md](docs/ROADMAP.md) for the staged implementation plan and provider constraints.
