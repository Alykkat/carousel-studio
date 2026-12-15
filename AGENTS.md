# Setting up Carousel Studio (instructions for coding agents)

A person has given you this repository and asked you to set it up. Follow these steps in order,
then tell them it's ready and how to use it. The editor runs locally; there is no account, API
key or build step. Ask before installing system software (Node.js, Git).

## 1. Check Node.js and Git

Run `node --version` and `git --version`.

- Node.js **22 or newer** is required (24 LTS recommended). YouTube downloads need it.
- If either is missing or Node is older, stop and ask the person to install it, or offer to do
  it with their package manager if they agree:
  - Windows: `winget install OpenJS.NodeJS.LTS` and `winget install Git.Git`, then open a new
    terminal so they are on PATH.
  - macOS: `brew install node git` (or the installer from https://nodejs.org; Git comes with
    `xcode-select --install`).
  - Linux: Node 22+ from https://nodejs.org or the distribution's NodeSource/nvm instructions;
    `git` from the package manager.

## 2. Get the code

Clone into a folder that will stay put, because the installed skill points at it. Use
`carousel-studio` in the home folder unless the person prefers somewhere else.

macOS / Linux:

```bash
git clone https://github.com/Alykkat/carousel-studio.git ~/carousel-studio
cd ~/carousel-studio
```

Windows (PowerShell):

```powershell
git clone https://github.com/Alykkat/carousel-studio.git "$HOME\carousel-studio"
cd "$HOME\carousel-studio"
```

If the folder already exists with this repository, run `git pull` in it instead.

## 3. Install and check

```bash
npm ci
npm test
node cli.mjs doctor
```

- `npm ci` also downloads ffmpeg for this platform.
- `doctor` prints JSON. `"ok": true` means everything required works; each failed check says
  what to do. See Troubleshooting below.
- If PowerShell refuses to run `npm` ("running scripts is disabled on this system"), use
  `npm.cmd ci` and `npm.cmd test` instead.

Optional, about a minute: `npm run smoke` runs the whole pipeline on a generated test video (no
network, no AI) and ends with `Smoke test passed.`

## 4. Install the skill

```bash
node cli.mjs install-skill
```

This installs the skill for the agents found on this machine (Claude Code in `~/.claude/skills`,
Codex in `~/.codex/skills`). Add `--claude` or `--codex` to choose. The installed skill runs the
CLI from this folder; if the folder moves, run this step again.

If the current agent (including a T3 Code session) cannot load the installed skill, read
[skill/SKILL.md](skill/SKILL.md) directly and replace `{{CLI}}` with the absolute CLI command
printed by install-skill. Give the person this guide path for future sessions.

## 5. Ask about Instagram branding

Ask once during initial setup before opening the editor. "What Instagram username should I
put on your slides? You can skip this." If skipped, continue. Otherwise validate the username
(1 to 30 letters, digits, dots or underscores, with an optional leading @, no consecutive dots and no dot at either end) and run
`node cli.mjs instagram "USERNAME"`. Report the result. Keep branding local. Do not look up
profiles or download photos. Existing handles and logos are preserved.

## 6. Open the editor

```bash
node cli.mjs serve
```

It starts the editor as a background process (it keeps running after this command returns),
opens it in the browser at http://127.0.0.1:4317 and prints the URL. If no browser can be opened,
give the person the URL. `node cli.mjs stop` stops it.

## 7. Tell the person

Say it's set up, and that to make carousels they:
1. start a new agent session (so the skill loads), then
2. ask: "Make Instagram carousels from <YouTube link or video file>".

The agent writes the carousels and opens them in the editor for review, editing and download.

## Troubleshooting

| Problem | Fix |
|---|---|
| `doctor`: ffmpeg missing or lacks a filter | Run `npm ci` again. With npm 11+, check that `allowScripts` in package.json still lists ffmpeg-static. Or install ffmpeg yourself and set `FFMPEG_BIN` to its path. |
| YouTube download fails | yt-dlp downloads itself into `~/.carousel-studio/bin` on first use; check the network or proxy, and that Node is 22+. If YouTube blocks downloads, use a local video file with `--captions`. You can also set `YTDLP_BIN` to your own yt-dlp. |
| "This video has no English captions" | Use a local video with a captions file (`ingest video.mp4 --captions video.srt`), or enable local transcription once: `npm install --no-save @huggingface/transformers` (about 150 MB on first use). |
| Port 4317 is busy | `serve` tries the next ports automatically, or pass `--port 5000`. |
| The editor doesn't start | See `~/.carousel-studio/editor.log`, or run `node cli.mjs serve --foreground` to see errors directly. |
| The agent doesn't know the skill | Start a new session. Check `doctor`'s `skill` line; re-run `install-skill` if needed. |

## Updating

```bash
git pull && npm ci && node cli.mjs install-skill && node cli.mjs stop && node cli.mjs serve
```

## Uninstalling

Run `node cli.mjs stop`, then delete the repository folder, the data folder `~/.carousel-studio`
(projects, videos, frames), and the skill folders `~/.claude/skills/carousel-studio` and
`~/.codex/skills/carousel-studio`.
