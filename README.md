# Carousel Studio

Turn **a video file on your computer** or **a YouTube link** into Instagram carousels.

**Copy this into your coding agent to get started.**

```text
Set up https://github.com/Alykkat/carousel-studio for me. Follow AGENTS.md.
Ask for my optional Instagram username and open the editor.
Show me how to use a local video file or a YouTube link.
```

<p align="center">
  <img src="docs/carousel-studio-podcasts.png" width="440" alt="Carousel Studio turns podcasts and chats into carousels. Two illustrated speakers face each other on separate slides." />
</p>

Works with **T3 Code, Codex, Claude Code**, or any coding agent that can run local commands,
read files and view images. Agents without skill support can follow the [guide](skill/SKILL.md)
directly, using `node cli.mjs` from the repo in place of `{{CLI}}`.

Choose from **11 editable looks**. Download individual 1080 x 1350 PNGs or a ZIP with the caption and hashtags.

Setup checks for [Node.js](https://nodejs.org) 22+ and [Git](https://git-scm.com).
Optionally give your agent your Instagram username. Setup adds it to your looks locally
without contacting Instagram. You can add your own image later under **Looks > Logo**.

Projects stay on your machine. Your agent may send transcripts and frames to its model provider.
The editor loads Google Fonts. YouTube links require internet access.

## Make carousels

Start a new session if your agent needs to reload skills. Pick either source.

**Video on your computer**

Paste the file path into your agent. No YouTube upload needed.

```text
Make Instagram carousels from "C:\Videos\episode.mp4" with captions "C:\Videos\episode.srt".
```

Replace the paths with your own. On macOS or Linux, a path might be `~/Videos/episode.mp4`.
Use SRT or VTT captions. If you have only the video, ask your agent to enable local transcription.
Carousel Studio copies the video into the project, so allow space for a second copy plus frames.

**YouTube**

Paste the link into the same agent.

```text
Make Instagram carousels from [paste YouTube link here].
```

### What happens next

1. Carousel Studio copies your local file or downloads the YouTube video and prepares the transcript.
2. Your agent picks the strongest ideas and writes 3–10 carousels. Each opens with a hook,
   followed by 3–5 slides that tell a short story.
3. Carousel Studio checks each quote against a continuous passage in the transcript.
4. Your agent reviews the frames and picks two shots per slide.
5. The editor opens in your browser for review, editing and download.

## Edit and download

![Editing a headline, switching looks and exporting four slides from a local video](docs/walkthrough.gif)

In the editor at http://127.0.0.1:4317 you can:

- browse each carousel as an Instagram post;
- edit captions, switch between narration and quote, add a second caption or a name tag;
- pick any frame by scrubbing the video, then drag and zoom to frame it;
- reorder, duplicate or delete slides, or add a new one straight from the transcript;
- see a warning when a frame is zoomed in past the video's resolution and would look soft;
- change fonts, colours, outline, case and highlight style (Text style tab), for a whole carousel
  or one slide;
- fix a misheard word everywhere in one go;
- save your brand as a Look (layout, fonts, colours, logo, handle);
- download PNGs, or a ZIP with the post caption and hashtags.

To open the editor any time: `node cli.mjs serve` in the carousel-studio folder (or ask your agent
to open it). It keeps running in the background; `node cli.mjs stop` stops it.

## Commands

Your agent runs these through the skill; you rarely need them yourself.

| Command | What it does |
|---|---|
| `doctor` | Checks Node, ffmpeg, the data folder, yt-dlp, the skill and the editor |
| `instagram <username>` | Adds your username to looks without a handle |
| `install-skill [--claude] [--codex]` | Installs the agent skill |
| `ingest <link or file> [--captions f.srt] [--start mm:ss] [--end mm:ss] [--speakers "…"]` | Downloads and transcribes; prints the transcript path |
| `guide [project]` | Prints the writing rules and the draft format |
| `apply <project> draft.json` | Checks quotes, grabs frames, makes contact sheets |
| `pick <project> picks.json` | Applies the chosen frames and framing |
| `serve [project] [--port n] [--no-open]` | Starts the editor in the background (or reuses a running one) and opens it |
| `stop` | Stops the editor |
| `list`, `show <project>` | Lists projects / shows one |

Run them as `node cli.mjs <command>` from the repository folder.

## Storage

Each project card shows the space used by its local files. **Free up space** removes unused
frame previews and keeps contact sheets. The editor recreates previews from the project video as
needed. Your edits, captions, selected frames, high-resolution stills and video stay in place.
**Delete project** permanently removes the entire project, including its video copy. Your
original file outside Carousel Studio and any exported downloads stay untouched.

## Privacy and data

- Projects (video, transcript, frames, your edits) live in `~/.carousel-studio`. Set
  `CAROUSEL_STUDIO_DATA` to use another folder.
- The editor only listens on your own computer (127.0.0.1) and refuses requests from other
  websites.
- Your coding agent sends the transcript and contact sheets to its model provider, like anything
  else you ask it to read. If you opt into branding, your agent also sees the handle.
- Network use: YouTube (when you use a link), GitHub (to download yt-dlp once), Google Fonts (in
  the editor) and, only if you turn on local transcription, the Whisper model download.

## Use it responsibly

- Use videos you have the right to repurpose: your own show, or with the creator's permission.
  Downloading from YouTube may be limited by YouTube's terms in your country.
- Carousels show real people's faces and words. Get consent where needed, credit the source, and
  don't put words in anyone's mouth: quotes are checked against the transcript, but auto-captions
  can be wrong, so listen to the original before you post.
- This is meant for your own use on your own computer, with your own agent subscription. Don't
  turn it into a hosted service on a personal subscription; that needs API keys and the
  provider's terms for that.

## How it works

- **Transcript:** YouTube captions via [yt-dlp](https://github.com/yt-dlp/yt-dlp), downloaded and
  checksum-verified on first use; or your own `.srt`/`.vtt`; or optional local Whisper.
- **Quote checking:** alignment of each quote against the timed transcript. A quote must be one
  continuous passage of words that were actually said; only sounds like "um" may be left out.
  Auto-captions can mishear words, so the check proves the quote matches the transcript, not the
  audio: listen before you post.
- **Frames:** ffmpeg grabs 8 candidates per slide (while the words are said, and around that
  moment) into a numbered contact sheet the agent looks at. The downloaded video is small (so the
  editor can scrub it), so once frames are chosen each one is fetched again in full quality: for
  YouTube, straight from the best stream (up to 4K, reading only that moment); for files, from the
  file itself. The frames within a sixth of a second either side are decoded and the sharpest of
  the same shot kept, which avoids motion blur. If YouTube can't be reached, the downloaded video
  is used and YouTube is tried again an hour later. Frames you choose in the editor are sharpened
  the same way, in the background.
- **Rendering:** the slides are drawn on a canvas in your browser, so what you see is what you
  download.

## Developing

```bash
npm ci
npm test          # unit tests
npm run smoke     # end-to-end on a generated video, no network
node cli.mjs serve
```

Third-party software is downloaded at install or first use, not included in this repository:
ffmpeg (via [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static), a GPL build) and the
[yt-dlp](https://github.com/yt-dlp/yt-dlp) standalone executable (Unlicense, bundling GPLv3+
components). Their licenses apply to those programs.

## License

[MIT](LICENSE)
