# Negative Converter

## Processing a photographer's camera scans

Use the packaged `nc-agent` or the local CLI from this checkout.
With MCP, call `plan_scans` before `develop_scans` with the same job and relative files.
Use `--inspect` to check camera scans and `--split` only for multi-frame scans.
A split plan lists the input sheets. Verify cell counts after conversion.
Keep scene balancing, reference profiles and dust repair opt-in.
Use `--review-from` in a new output directory to retry just flagged frames.
Only count a skip as complete if `verified` is true. Read [the batch guide](docs/agent-batch.md)
for formats, roll grouping and review codes. No account, camera connection or
upload is needed. From source, use Node 22+ with Chrome or Chromium. Install missing
dependencies with `npm ci`. Set `CHROME_BIN` for a nonstandard browser location.

1. Use only the files or directories the photographer identified. Keep the
   originals intact. Prefer a separate sibling output directory per run or look.
2. Run `node scripts/agent.mjs --input "/path/roll" --output "/path/positives" --dry-run`.
   Inspect the JSON for unexpected files, collisions and existing outputs.
3. Run the same command without `--dry-run`. Default output is a 16-bit TIFF.
   For a quick proof use `--format jpeg --limit 3` in a separate directory.
   Use `--film color` or `--film bw` for known negatives. Use `--match-roll`
   only for a compatible roll that needs shared colour correction. Keep
   independent rolls in separate folders.
4. Read stdout as JSON even on exit 1. Count exported, skipped and failed
   photos independently. List flagged filenames and translate their review
   codes. Report paths to the output directory, manifest and Studio project.
   An empty review list does not certify the photograph's appearance.
5. Retry failed inputs with the same options. Never remove old outputs to
   force a new conversion. Keep photos and manifests out of Git.

## Working on the code

The same Studio pipeline powers the CLI, web and Tauri apps. Keep the agent
bridge out of ordinary builds. Run `npm test`, `node scripts/agent-smoke.mjs`
and `npm run build:web` for batch changes. Use the existing Rust and browser
smokes for affected paths. Follow the release conventions in [CLAUDE.md](CLAUDE.md)
when publishing, including separate test, CI and documentation commits and
customer-facing Whats-New trailers for app changes.
