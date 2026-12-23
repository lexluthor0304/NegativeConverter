# Negative Converter

## Developing someone's scans

Use the command line of this checkout, the packaged `nc-agent`, or the MCP server's
`plan_scans` and `develop_scans`. [docs/agent-batch.md](docs/agent-batch.md) has every option,
field and review code. It needs Node 22 or newer and Chrome or Chromium (`npm ci` once,
`CHROME_BIN` for an unusual place), no account and no upload.

1. Use only the files or folders the person named. Keep one roll per folder: its photos agree on
   film and color balance. Put the results in a new folder beside them, never among the originals.
2. `node scripts/agent.mjs --input "/path/roll" --output "/path/positives" --dry-run`. Read the
   JSON: unexpected files, names that collide, photos that exist already.
3. The same command without `--dry-run`. The defaults suit most rolls: film recognized, picture
   framed, natural style, 16-bit TIFF. Name the film (`--film color`, `--film bw`) when the person
   knows it. Add `--inspect` for camera scans, `--split` only when a scan holds several pictures,
   `--dust` or `--color-correct` only when asked for or needed.
4. Read the JSON on standard output even when the exit code is 1. Count exported, skipped and
   failed photos separately; a skip counts when `verified` is true. Name the photos with review
   codes and say in plain words what to look at. An empty list does not mean the photo is
   beautiful: the person decides.
5. For changes write small amounts into `--edits` (`{"frame-02.dng":{"brightness":6}}`) and use
   `--review-from` or a new output folder. Never delete earlier results to get a new conversion.
   Keep photos and reports out of Git.

## Working in the open page

When the person has the converter open in a browser you control, call the page's own tools
instead of clicking: `await window.negativeConverter.run("read_roll")`, or the same names
through WebMCP. They answer in words and numbers, never with pictures. The person has to
choose the scans. See [docs/page-tools.md](docs/page-tools.md).

## Working on the code

The same pipeline powers the command line, the web page and the apps. Its layers and the
imports they may make are checked by `negative2positive/src/architecture.test.mjs`. The bridge
of the command line (`src/app/agentStudio.js`) stays out of ordinary builds, which have the
page's tools instead (`src/app/pageTools.js`).

Run `npm test`, `node scripts/agent-smoke.mjs` and `npm run build:web` for batch changes. Use
the existing Rust and browser smokes for affected paths. Follow the release conventions in
[CLAUDE.md](CLAUDE.md) when publishing, including separate test, CI and documentation commits
and customer-facing Whats-New trailers for app changes.
