# AI Hub Codex

A local-first Windows desktop workspace for projects, project memory, coding-agent sessions, files, terminal, and Git. The workspace owns project history and handoffs. AI providers run through their supported local runtimes.

## Current working features

- Electron desktop shell with renderer sandboxing, context isolation, and a narrow preload bridge.
- SQLite project registry, project brain, local agent conversations, and activity history.
- Open existing project folders, browse files, rename project labels, and unlink projects without deleting their folders.\n- Read and edit existing text files under project path checks.
- Read and edit existing text files up to 2 MB. Edits check for external changes before writing.
- Native-confirmed terminal commands, with long-running process output and stop support.
- Git status and diff, explicit local commit confirmation, and explicit push-to-origin confirmation.
- Official Antigravity CLI ACP adapter: real agent messages, tool progress, cancellation, local transcript persistence, project brain and recent conversation context.
- Native permission prompts for ACP tool approval requests.\n- Attach text files, documents, and images through ACP resource links; images are embedded only when the agent advertises image support.\n- Start Expo development servers from the terminal and review their real process output.
- Portable `PROJECT_HANDOFF.md` export.
- NSIS Windows installer configuration.

## Set up on Windows

1. Install Node.js 20 or newer, Git for Windows, and the official Antigravity CLI.
2. In PowerShell, sign in to Antigravity once using its [official CLI flow](https://antigravity.google/docs/cli/acp/). For a personal Google account, run `agy acp --login`. Confirm `agy acp --help` works.
3. In this repository, run:

   ```powershell
   npm install
   npm start
   ```

4. Open a project folder, then select **Connect Antigravity**. The app launches the local `agy acp` runtime. Review each permission prompt before allowing agent tools.

To build a Windows NSIS installer on Windows, run `npm run dist`. The installer is written to `release/`. This repository currently does not include a built installer binary.

## Provider boundaries

Antigravity uses the [official ACP interface](https://antigravity.google/docs/cli/acp/) documented by Google. It uses the CLI's existing sign-in and permissions; AI Hub Codex does not extract or store Google credentials. This first adapter starts a new provider session on each connection and reconstructs context from the locally saved conversation and project brain.

Google's consumer Gemini app does not expose a supported way for this independent app to use a Google AI Pro consumer subscription. The Gemini API is a separate product and is not used as a substitute here. No Gemini API key or paid inference API is required or claimed to work.

Multiple independent Google account sessions, account quota reporting, Gemini consumer conversations, and account switching are not available through the current adapter. No quota pooling or automatic account rotation is implemented. Antigravity usage details are shown only if the provider reports them; otherwise usage is unavailable.

## Data, permissions, and limits

- SQLite database: Electron's per-user application data folder.
- Project files remain in their selected folder. Transcript and project memory remain local to the PC.
- Terminal and Antigravity tools run with the current Windows user's permissions. Native prompts ask before terminal commands and ACP permissions, but this is not a sandbox. Use only trusted projects and commands.
- File editor blocks symlinks, project path escapes, binary files, and files over 2 MB. It writes existing files only.
- Git commit stages non-ignored changes in the selected project. Review the file list before confirming.
- Git push uses the existing `origin` remote and Git credential configuration; it always asks before sending commits.

## Verification

`npm test` passed 4 local tests for ACP framing and renderer element references. The source JavaScript syntax and package JSON were checked. Dependency installation stalled in this environment because it could not reach package hosts, so the Electron app and installer were not launched or built. On Windows with network access, run `npm install`, `npm test`, and `npm run dist`. See [the implementation roadmap](docs/ROADMAP.md) for remaining capabilities and provider limitations.
