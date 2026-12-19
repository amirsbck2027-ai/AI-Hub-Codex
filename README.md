# AI Hub Codex

Local-first desktop workspace foundation. The repository was empty when implementation started.

## Implemented in this initial commit
- Electron desktop shell with context isolation and a narrow preload bridge.
- Local SQLite project registry.
- Project directory selection and top-level file listing.
- Project-scoped command execution through the system shell.
- Persistent PROJECT_HANDOFF.md writing and activity records.
- Minimal dark workspace, project navigation, chat placeholder and terminal overlay.

## Important status
This is an initial working foundation, **not yet the complete product**. Gemini, Antigravity and Codex subscription adapters, provider account management, real agent chat, secure credential storage, PTY terminal, editor, Git operations, browser automation, Expo QR workflow, image generation, installer and automated end-to-end validation remain to be implemented. The UI explicitly refuses to fake provider responses.

## Run locally
Requires Node.js 20+ and npm.

    npm install
    npm start

## Architecture
- main.js: Electron main process, SQLite persistence, filesystem and terminal IPC.
- preload.js: explicit renderer IPC bridge.
- renderer/: UI.

## Security
Terminal commands run with the current user's permissions in the selected project folder. Run only trusted commands. Before distribution, add command approval controls, robust path validation, PTY isolation, secure OS credential storage, permission prompts and security tests.
