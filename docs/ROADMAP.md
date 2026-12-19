# Implementation roadmap

This roadmap distinguishes working local features from provider-dependent work. Do not mark an integration complete until a documented supported flow has been implemented and exercised.

## 1. Local workspace foundation (in progress)
- Electron shell, isolated renderer, SQLite persistence.
- Project selection, file listing, shared project brain, activity history, portable handoff.
- Confirmed terminal command execution.
- Next: restart recovery, terminal cancellation and richer file navigation.

## 2. Provider adapters and accounts
- Verify current official consumer and runtime integration documentation first.
- Implement only permitted authentication and runtime protocols behind adapters.
- Store secrets in Windows Credential Manager through a reviewed native bridge.
- Keep provider identity, authentication status, and usage records separate; show unavailable when providers expose no supported usage data.
- Never emulate login, scrape private tokens, rotate accounts to bypass quotas, or substitute a paid API silently.

## 3. Conversations and shared project context
- Persist conversation sessions and messages locally.
- Attach project brain and explicit file selections to agent context.
- Record tool events and checkpoints; support cancellation and handoff across sessions.

## 4. Development tools
- Add safe file viewing/editing, Git status/diff, and authenticated GitHub workflows.
- Upgrade terminal process handling to a PTY with bounded output, process lifecycle controls, and permission prompts.
- Add browser integration only through a documented and user-configured mechanism.

## 5. Media and mobile workflows
- Handle document/image attachments with clear local storage and size limits.
- Add image generation only through an available supported integration.
- Detect actual Expo QR output and show real server errors; never synthesize QR or image results.

## 6. Release readiness
- Add unit and integration coverage for database migration, memory isolation, path boundaries, process cancellation, and provider adapters.
- Run lint, type checks, application build, and Windows launch checks in CI.
- Add installer, signing/update decisions, accessibility review, and resource measurements before calling the application production-ready.
