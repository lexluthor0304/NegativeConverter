# Local batch development for agents

For camera scans, point the agent at a
folder and give it a separate output path. For example, “Process the colour
negatives in /Photos/Roll12 into 16-bit TIFFs in /Photos/Prints12. Keep the
originals and tell me which frames need checking.” For a grid of multiple
pictures in one capture, use `--split`. Inspect the resulting contact sheet for missed frames.

In the local standalone package replace `node scripts/agent.mjs` with
`./nc-agent` (on Windows, `nc-agent.cmd`). Keep the package together.
It includes Node and Chromium. The app and the CLI run independently.

For a source checkout use Node 22 or newer and Chrome or Chromium. Run
`npm ci` once. The command builds Studio into a temporary directory and
runs a fresh offline browser context. The driver fulfils bundled asset
requests locally. It does not start a server or load a personal profile.
The web and store builds omit the bridge. Set `CHROME_BIN` if needed.

```sh
node scripts/agent.mjs --help
node scripts/agent.mjs --input "/Photos/Roll12" --output "/Photos/Prints12" --film color --dry-run
node scripts/agent.mjs --input "/Photos/Roll12" --output "/Photos/Prints12" --film color
```

The npm equivalent starts with `npm run --silent agent --`. Use one
`--input` per file or folder. Folder discovery uses Studio's image
extensions including camera RAW, TIFF, JPEG and HEIC. It ignores hidden
entries, symlinks and the output tree. `--recursive` mirrors subfolders.
`--limit N` takes the first N files in natural order, including skips.
Colliding destinations are rejected during planning.

| Option | Behaviour |
| --- | --- |
| `--film auto` | Detect each frame. Force `color`, `bw`, `positive` or `bw-positive` for known film. |
| `--crop auto` | Keep the frame when detection is uncertain. Use `off` for full borders. |
| `--format tiff` | TIFF and PNG default to 16 bits. Use `--depth 8` for smaller files. JPEG is 8-bit with `--quality 92` by default. |
| `--dust` | Enable local dust removal without a downloaded AI model. |
| `--color-correct` | Enable the per-frame correction for aged film. |
| `--match-roll` | Also match at least three compatible measurements. Set `--strength 0` to `100`, default 75. |
| `--inspect` | Add capture diagnostics. See [Scan station](scan-station.md) for review codes. |
| `--scenes` | Add small scene-based adjustments after inspection. |
| `--split` | Look for multiple cells in each scan. The dry run lists parents only. Unsplit scans stay whole. |
| `--profile FILE` | Apply one exported .station.json profile. Use a matching light setup. Flat fields require unsplit captures. |
| `--proofs`, `--contact` | JPEG proofs up to 2048 pixels and numbered 6 by 6 JPEG sheets. |
| `--dust-mode fixed` | Limit removal to recurring specks that the single-frame detector also found. |
| `--dust-mode standard`, `--dust-mode restore` | Regular or stronger removal. Inspect fine detail after repair. |
| `--masks` | Save a PNG mask alongside each repaired export. White means selected for repair. |
| `--edits FILE` | Per-frame JSON map of settings, applied after scene recommendations. |
| `--retries N` | Retry a failed render 0 to 3 times. Default 1. |
| `--review-from FILE` | Select failed and flagged inputs from an earlier JSON manifest. Keep split mode consistent and use a new output directory. |

Matching groups by immediate folder, identified stock and film interpretation.
Unknown stocks in a folder can group together. A group with too few readings
keeps individual corrections. Matching reads peers again on a partial rerun,
including files whose outputs already exist. Keep inputs and options the same
when resuming. Use a new output directory for a different look.

## Reading the result

Stdout contains one JSON object, progress goes to stderr. Exit 0 means the
plan or run succeeded, 1 means a processing or write failure, and 2 means
invalid arguments or inputs. Check `error` at the top level as well as each
file. A failed photo does not stop later photos when the browser is healthy.

Schema 1 reports `dryRun`, `options`, `output` and `files`. Each entry gives
`input`, `output` and `status` (planned, skipped, excluded, exported or failed).
Exported frames include width, height, bytes, film, crop, matched and review.
Failed entries have an error. An interrupted job can leave planned entries.
For example, `DSC_1234.NEF` produces `DSC_1234.NEF.positive.tiff`.
The output filesystem must support hard links to publish completed files
without overwriting an existing path. Each exported photo gets a `.nc.json` receipt. A verified skip
checks SHA-256 for the input, main image and requested proofs and masks,
plus a key covering the recipe, engine revision, profile and relevant peers.
The updated renderer uses `nc-station-3`. Choose a fresh output directory
for a job previously run under `nc-station-2`. Existing files remain in
place. The separate station profile format stays at `nc-station-1`.
An interrupted write can leave a file without a receipt. An unverified,
missing or altered artifact is a failure. Retain it and choose a fresh folder.
Only per-frame artifacts are verified. Keep the manifest, contact sheets and
project separately. Only newly rendered images appear in a resumed project.

When work runs, `manifest` points to a new JSON report containing local paths.
`project` points to the new `.ncroll.json` for successfully exported frames
from this run. Keep the original captures. In Studio, import those originals
and open the project to inspect or adjust its saved recipes. A dry run or an
all-skipped run writes nothing.

| Review code | Inspect |
| --- | --- |
| reviewFrame | Crop, borders or an incomplete frame |
| reviewFilmType, reviewDx | Film polarity and edge markings |
| reviewWhiteBalance | Neutral colour balance |
| reviewHighlights, reviewShadows | Clipped highlights or blocked shadows |
| reviewBlue | Unusually flat blue channel |
| reviewRepair | Large dust repair area |
| reviewDeviation, reviewRoll | Exposure or colour relative to peers |
| reviewUnmatched | Missing roll correction, including an undersized group |

These are suggestions based on detection and reduced image measurements.
They do not discard photographs. To retry a questionable crop, specify that
file alone and use `--crop off` with a new output folder.


## Edit a roll

Use unique basenames or absolute input paths as keys. Add `#1`, `#2` and so
on for split cells, following the manifest's `cell` field. Exposure ranges
from −300 to 300, temperature, tint and contrast from −100 to 100, saturation
from 0 to 200. Values use Studio slider units.

```json
{"frame-02.dng":{"coreExposure":12,"coreTemperature":-3,"coreTint":2,"coreContrast":4,"coreSaturation":100}}
```

```sh
./nc-agent --input ./roll --output ./prints --inspect --scenes --proofs --contact --dry-run
./nc-agent --input ./roll --output ./prints --inspect --scenes --proofs --contact
./nc-agent --input ./roll --output ./retry --review-from ./prints/batch-UUID.json --edits ./edits.json
```

## MCP over stdio

Set the command to the absolute path of `nc-mcp`. Pass two existing,
non-overlapping directories as arguments, first input then output. For
source use `npm ci --prefix scripts/agent-mcp` and run
`node scripts/agent-mcp/server.mjs INPUT OUTPUT`.

```json
{
  "mcpServers": {
    "negative-converter": {
      "command": "/path/to/NegativeConverter-Agent/nc-mcp",
      "args": ["/Photos/Unprocessed", "/Photos/Prints"]
    }
  }
}
```

Call `plan_scans` then `develop_scans` with the same arguments, for example
`{"job":"roll12","files":["roll12"],"proofs":true,"contact":true}`.
MCP always inspects and descends into folders. An omitted file list means
the entire mounted input. Optional `adjustments` takes the edit map directly,
`profile` is relative to the input root and `reviewFrom` is a previous
`job/batch-UUID.json` under output. Choose a fresh job for a retry or
different settings. Allow time for RAW processing in the client's timeout.
The tool returns local filenames, paths and measurements to its caller.
Use a trusted local client when this information is private.

Build locally with `npm ci`, `npm ci --prefix scripts/agent-mcp`, then
`PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/nc-playwright" node scripts/package-agent.mjs`.
The build may download the matching headless browser. Choose a new destination
as the script's first argument for later builds. This package targets the
build host and has no distribution signature.
