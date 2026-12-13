# Local batch development for agents

For camera scans with **one photograph per file**, point the agent at a
folder and give it a separate output path. For example, “Process the colour
negatives in /Photos/Roll12 into 16-bit TIFFs in /Photos/Prints12. Keep the
originals and tell me which frames need checking.” For a grid of multiple
pictures in one capture, use Split selected in Studio first.

Use a source checkout with Node 22 or newer and Chrome or Chromium. Run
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
`input`, `output` and `status` (planned, skipped, exported or failed).
Exported frames include width, height, bytes, film, crop, matched and review.
Failed entries have an error. An interrupted job can leave planned entries.
For example, `DSC_1234.NEF` produces `DSC_1234.NEF.positive.tiff`.
The output filesystem must support hard links to publish completed files
without overwriting an existing path. A skip only checks existence.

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
