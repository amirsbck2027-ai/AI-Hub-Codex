# Implementation status

AI Hub Codex has working local project tools and an Antigravity ACP adapter. It is not yet the complete product in the master build brief. Features below are labeled according to what the current code actually does.

## Implemented in this branch

- Electron desktop shell with context isolation, renderer sandboxing, and a narrow preload API.
- SQLite project registry, project brain, conversation transcript, and activity log.
- Open, rename, and unlink projects without deleting their on-disk folders.
- Browse directories and edit existing text files up to 2 MB with path checks, symlink blocking, and external-change detection.
- Run a command or long-running process in a selected project folder after native confirmation; stop the active process.
- Git status and diff, confirmed local commits, and confirmed push to the configured `origin`.
- Official Antigravity CLI ACP adapter over JSON-RPC stdio, with real streamed agent messages, cancellation, tool events, and native permission dialogs.
- ACP prompt context includes project memory and recent conversation history. Local transcript data is retained between app sessions.
- Attachments pass as ACP resource links; text and images are embedded only when the agent advertises those capabilities.
- Expo development server can be started in the terminal; detected `exp://` and `exps://` URLs produce a scannable Expo Go QR panel.
- Export `PROJECT_HANDOFF.md` from the persistent project brain and activity.
- NSIS Windows installer configuration.

## Provider integration boundaries

- Antigravity requires the official CLI, a Google sign-in completed through that CLI, and an ACP-capable version. AI Hub Codex does not read Google credentials. Official setup: [Antigravity ACP](https://antigravity.google/docs/cli/acp/) and [CLI installation](https://antigravity.google/docs/install/).
- Current ACP integration creates a new provider conversation at each connection and sends locally stored transcript context back to it. The application transcript itself remains provider-independent.
- The Gemini consumer app has no supported external API for reusing Google AI Pro subscription access from this app. The Gemini API is separate and is not called here. No paid API is required or hidden.
- Independent multi-account sessions, account switching, quota tracking, and account rotation are not implemented. Usage is displayed as unavailable when the supported runtime does not report it.

## Still required for the full brief

- Real PTY terminal with an interactive terminal emulator, session resize, and crash recovery.
- Dedicated account management and official independent provider profiles, if supported by the provider.
- Gemini consumer workspace, image generation, and model selection through supported non-paid access (not currently available).
- GitHub OAuth screens, repository clone UI, pull-request/issues workflows, and credential management through a Windows credential store.
- Browser automation and browser capture.
- Mobile device workflows, screenshot capture, and actual image result saving.
- Rich document parsing, attachment history, and conversation export.
- Settings and diagnostics pages, keyboard shortcut customization, accessibility review, and performance profiling.
- Windows installer build, icon, signing/update decisions, and end-to-end validation on a Windows installation.

## Verification status

- JavaScript syntax checks passed for the main process, preload, ACP runtime, renderer, and ACP unit tests.
- ACP transport unit tests passed (3 tests).
- A dependency install was attempted but stalled because this environment could not resolve GitHub/NPM hosts. The Electron app, native SQLite binding, real Antigravity login/session, and Windows installer have not been exercised here.

Before calling the project production-ready, run `npm install`, `npm test`, and `npm run dist` on a Windows PC with network access, then exercise the workflows above with a signed-in Antigravity CLI.
