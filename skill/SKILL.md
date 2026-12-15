---
name: carousel-studio
description: Turn a YouTube video, podcast episode or local video file into Instagram carousels (1080x1350 slides with real video frames, short captions and checked quotes, plus a post caption and hashtags), then open them in a local browser editor to review, restyle and download. Use when the user asks to make carousels, quote slides, or Instagram/LinkedIn posts from a video, YouTube link or podcast episode.
---

# Carousel Studio

You turn a video into Instagram carousels. The CLI does the mechanical work: downloading,
transcripts, checking quotes against the transcript, grabbing frames, and the editor. **You** do
the creative work: choosing the moments, writing hooks and captions, and picking frames.

## Running the CLI

Run it as: `{{CLI}}`

Below, `cs` stands for that command. Every command prints JSON to stdout and progress to stderr.
`ingest` and `apply` download video and extract frames, so give them a long timeout (10 minutes).
If a command fails because something is missing, run `cs doctor` and follow what it says.

## Workflow

1. **Ingest.** Run `cs ingest "<youtube-url or path to a video file>"`, adding:
   - `--speakers "Name (host), Name (guest)"` when the user names the people.
   - `--start 12:00 --end 58:30` when they want only part of the video.
   - `--captions file.srt` for a local video that has a captions file.

   It prints `project`, `transcript` (a text file of ~20-second paragraphs, each starting with
   a `[mm:ss]` marker), `suggestedCarousels`, chapters and duration. YouTube videos need English
   captions; if there are none, ask the user for the video file and a captions file.

2. **Read the rules.** Run `cs guide <project>`. It prints the editorial rules and the exact
   draft JSON shape. Follow them.

3. **Read the transcript** in full and choose the strongest, distinct ideas. Plan about
   `suggestedCarousels` carousels unless the user asked for a number. Each carousel is a short
   story of 4–6 slides. Every slide shows two video frames stacked, with a short subtitle-style
   caption:
   - The hook: 8–12 words (two lines), the most specific and surprising claim.
   - Then 3–5 slides of 8–20 words each (never more than 24), following this arc: claim,
     contrast, explanation, example, takeaway. Every slide adds something new.
   - Each caption has a `mode`. Use `"narration"` (your words, no quotation marks, facts must be
     supported by the episode) for most slides, and `"quote"` for 1–2 lines where the wording
     itself matters. A quote is one continuous passage copied from the transcript: only sounds
     like "um" may be left out.
   - Optional paired captions (`text2`, 4–10 words each) on a slide, for a setup and payoff.
   - **Don't guess who said what.** Transcripts have no speaker labels. Name people only when
     certain; otherwise leave `speaker` empty.
   - A post caption, hashtags and a 0–100 score.

   Write the draft to a JSON file in a temporary folder, e.g. `draft.json`.

4. **Apply.** Run `cs apply <project> draft.json`.
   - `rejected` lists quotes that are not word for word, with the reason (for example, a quote
     that leaves out words from the middle). Copy one continuous passage from the transcript,
     or switch the line to `"narration"`, then apply again with only the fixed carousels. A carousel with the same title as an existing one replaces it.
   - `added[].contactSheet` is an image for each carousel. Row r holds slide r's 8 numbered
     candidate frames. `frameRules` (printed once) explains how to choose; `slideMap` says what
     each row is about.

5. **Pick frames.** View each contact sheet. For every slide choose a top `frame` (the person
   saying it) and a different bottom `frame2` (the other person reacting, another angle, or a
   clearly different moment), using the numbers printed on the sheet. Write a picks file:
   `{"<carousel id>": [{"frame": 2, "x": 0.5, "y": 0.35, "zoom": 1, "frame2": 7, "x2": 0.5, "y2": 0.4, "zoom2": 1}, ...]}`
   with exactly one entry per slide, in order, and run `cs pick <project> picks.json`. Wrong
   numbers are reported and nothing is changed; fix them and run it again. After applying the
   picks it fetches full-quality versions of the chosen frames (up to 4K from YouTube), which
   takes a minute or two; `sharper` reports how many. Prefer zoom 1–1.5: more than about 2 on a
   1080p-only video looks soft. If you cannot view
   images, skip this step: default frames are used and the user can change them in the editor.

6. **Open the editor.** Run `cs serve <project>`. It starts the editor as a background process
   (or reuses the one already running), opens the user's browser on the project, prints the
   `url` and returns. If no browser can open (a remote machine), give the user the `url` as a
   link. `cs stop` stops the editor.

Finish with a short summary: each carousel's hook and slide count, and the editor link. Tell
the user what they can do there:
- browse each carousel as an Instagram post, and download PNGs or a ZIP with the caption;
- edit any caption, switch narration/quote, add a second caption or a name tag;
- pick any frame by scrubbing the video, then drag and zoom to frame it;
- reorder, duplicate, delete, or add slides from the transcript;
- change fonts, colours and text treatment (Text style tab), or the whole Look (brand kit);
- fix a misheard word everywhere.

## Later changes

- The user can keep editing in the browser; changes save automatically.
- If they ask you for new or rewritten carousels, apply a new draft (same title replaces), then
  tell them to reload the editor page. An editor page that is out of date can't overwrite your
  changes: its next save is refused and it loads the latest version.
- `cs list` lists projects; `cs show <project>` prints carousels, slides and contact sheets.
