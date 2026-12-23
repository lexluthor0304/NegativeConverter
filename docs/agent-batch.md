# Developing folders of scans

For an agent, a script or anyone at a terminal: a folder of scans goes in, finished photos come
out. It is the same converter as the app, run in an offline browser without a window. Nothing is
uploaded, originals are never changed, and files that exist are never overwritten.

An agent on the open page of the converter uses the [page's own tools](page-tools.md) instead.

```sh
npm ci                                   # once; needs Node 22 or newer and Chrome or Chromium
node scripts/agent.mjs --input "/Photos/Roll12" --output "/Photos/Prints12" --dry-run
node scripts/agent.mjs --input "/Photos/Roll12" --output "/Photos/Prints12"
```

The dry run lists what would be done and writes nothing. In the standalone package the command is
`./nc-agent` (`nc-agent.cmd` on Windows); it brings Node and Chromium. `CHROME_BIN` names a browser
that is not found by itself.

## What happens by itself

For every photo: the kind of film is recognized, the picture is found and straightened, the orange
mask comes off, exposure and color are balanced. The photos of one folder are taken for one roll
once there are three: they are read first, and agree on the kind of film, the color of its base,
the evenness of the light they were scanned on and the color balance, each keeping its own
exposure. `--alone` develops every photo by itself.

## Options

Give one `--input` per file or folder. A folder gives every kind of file the app opens, in natural
order; hidden files, links and the output folder are left out.

| Option | What it does |
| --- | --- |
| `--recursive` | Subfolders too, each a roll of its own |
| `--limit N` | The first N files only |
| `--film auto` | Recognized for each photo. `color` or `bw` for negatives, `positive` or `bw-positive` when all are known to be the same |
| `--crop auto` | Cut to the picture where it is found. `off` keeps the whole scan |
| `--style natural` | `warm`, `vivid` or `soft` for every photo |
| `--edits FILE` | Amounts for single photos, see below |
| `--format tiff` | 16-bit TIFF. `png`, or `jpeg` with `--quality 92`; `--depth 8` for smaller files |
| `--dust` | Repairs dust and scratches. `--dust-mode fixed` only specks that repeat from photo to photo, `restore` more, for damaged film |
| `--masks` | Saves a PNG of what was repaired beside each photo |
| `--split` | For scans that hold several pictures, such as strips of film: each becomes a photo |
| `--color-correct` | For film that aged. `--match-roll` corrects a roll alike, `--strength 0` to `100` |
| `--inspect` | Checks the scans themselves: sharpness, clipping, dust that repeats. Codes in [scan-station.md](scan-station.md) |
| `--scenes` | Evens out photos of the same scene after the inspection |
| `--profile FILE` | A `.station.json` from the camera scanning desk, for the same light |
| `--proofs`, `--contact` | JPEGs of 2048 pixels, and contact sheets of 36 |
| `--retries N` | Tries a photo again, 0 to 3 times |
| `--review-from FILE` | Only what an earlier report marked or could not do, into a new folder |

## The answer

Standard output is one JSON object, progress goes to standard error. The exit code is 0 when all
went well, 1 when a photo or a write failed, 2 when the command was wrong. Look at `error`, and at
each entry of `files`: a photo that fails does not stop the others.

| Field | Meaning |
| --- | --- |
| `status` | `planned`, `exported`, `skipped` (there already, and verified), `excluded`, `failed` with an `error` |
| `output`, `width`, `height` | `DSC_1234.NEF` becomes `DSC_1234.NEF.positive.tiff` |
| `film` | `color_negative`, `black_and_white_negative`, `color_positive`, `black_and_white_positive` |
| `style`, `amounts` | What it was printed with |
| `crop`, `roll` | The frame, and whether it shares the balance of its roll |
| `pictures` | How many pictures the scan shows, when they were printed as one photo |
| `cell` | Which picture of a split scan it is, from 1 |
| `review` | What a person should look at |

| Code in `review` | Look at |
| --- | --- |
| `reviewFrame` | The crop, or a picture that is not complete |
| `reviewFilmType`, `reviewDx` | Whether it is a negative, and which film |
| `reviewWhiteBalance` | The color balance |
| `reviewHighlights`, `reviewShadows` | Lights or shadows without detail |
| `reviewBlue` | A blue layer without a picture |
| `reviewRepair` | A large repair |
| `reviewDeviation` | Exposure or color unlike the rest of the roll |
| `reviewUnmatched` | Aged film that was not corrected with its roll |
| `severalPictures` | A scan of several pictures that was printed whole. With `--split`, and `--review-from` this report, each becomes a photo |

They are hints from measurements. Nothing is thrown away.

`manifest` names the report on disk, `project` a `.ncroll.json` with every recipe: open the
originals in the app, then this file, and go on by hand.

## Amounts

`--edits` takes a JSON file. The keys are file names, or full paths where names repeat; `#1`, `#2`
name the pictures of a split scan. The words are those of the page's tools.

```json
{ "frame-02.dng": { "brightness": 6, "warmth": -5 }, "frame-07.dng": { "style": "soft" } }
```

`brightness`, `contrast`, `warmth`, `green_magenta` and `red_cyan` go from -100 to 100,
`saturation` from 0 to 200 with 100 in the middle. Small steps do: 5 shows, 15 is a lot, and 28 of
brightness are one stop.

```sh
node scripts/agent.mjs --input ./roll --output ./prints --inspect --contact
node scripts/agent.mjs --input ./roll --output ./retry --review-from ./prints/batch-UUID.json --edits ./edits.json
```

## Going on after an interruption

Run the same command again. Each finished photo has a receipt (`.nc.json`) with checksums of the
original, the photo and everything that went into it, the other photos of its roll included. A
photo whose receipt still holds is skipped. One that does not is an error, never overwritten: take
a new output folder. Photos developed by an earlier version (`nc-station-3` and before; this one is
`nc-station-4`) need one too. The output has to be on a disk that supports hard links.

## MCP over stdio

The server has two tools, `plan_scans` and `develop_scans`, and sees two folders: the first is
read, the second written. They have to exist and must not contain each other.

```json
{
  "mcpServers": {
    "negative-converter": {
      "command": "node",
      "args": ["/path/to/NegativeConverter/scripts/agent-mcp/server.mjs", "/Photos/Unprocessed", "/Photos/Prints"]
    }
  }
}
```

Run `npm ci --prefix scripts/agent-mcp` once before. In the standalone package the command is
`nc-mcp` with the two folders.

Call `plan_scans`, then `develop_scans` with the same arguments, for example
`{"job":"roll12","files":["roll12"],"contact":true}`. The scans are always inspected and folders
read to the bottom; without `files` that is everything. `adjustments` takes the amounts directly,
`profile` is a path in the input, `reviewFrom` a `job/batch-UUID.json` in the output. Other
settings need another `job`. Allow for the time RAW files take. The answer names local files, so
use a client you trust with those names. No picture is returned.

## The standalone package

`npm ci`, `npm ci --prefix scripts/agent-mcp`, then
`PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/nc-playwright" node scripts/package-agent.mjs [folder]`.
It is made for the machine that builds it, may download the matching browser once, and is not
signed. The web and store builds do not contain the command line's bridge.
