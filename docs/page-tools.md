# Tools for agents on the page

An agent that works in the browser does not have to find buttons on a screenshot. The
page offers what it can do as sixteen tools, each with a description and a JSON schema:

- as `window.negativeConverter`, in every browser and in the apps, for an agent that can
  run a script in the page;
- as [WebMCP](https://webmachinelearning.github.io/webmcp/) tools through
  `document.modelContext`, where the browser has it. Chrome tests this as an origin trial:
  it works for visitors once the site's owner has registered the origin and the page
  carries the token, and before that with the flag in `chrome://flags`.

Both lead to the same commands as the buttons and the keyboard (`src/app/studioCommands.js`),
so an agent's edit is one step of Undo, appears in the history and can be taken back by
the person.

A tool returns when the photo on screen shows the result, and answers in words and
numbers. **No picture leaves the page**, not even a small one: `measure_photos` describes
a print by its lightness, black and white points and casts. A page cannot open files by
itself either. The person chooses or drops the scans.

For folders of scans without a person at the screen, use the
[command line or the MCP server](agent-batch.md).

## Calling them

```js
negativeConverter.tools();                       // names, descriptions, inputs
await negativeConverter.run('read_roll');        // what is open, and what to check
await negativeConverter.run('measure_photos', { photos: 'all' });
await negativeConverter.run('adjust_print', { photos: [3, 4], brightness: 6, warmth: -5 });
await negativeConverter.run('undo');
```

`run` never throws. When something cannot be done it answers `{ error }` with the reason,
for example that the photo is still being opened.

`photos` is `"open"`, `"selected"`, `"all"`, or a list of numbers and file names from
`read_roll`. Left out, it means the open photo and those selected with it, which is what
the person's own edits reach.

## The tools

| Tool | What it does |
| --- | --- |
| `read_roll` | Lists the photos with film, settings, framing, repairs and what to check |
| `measure_photos` | Measures finished prints, and how each differs from its roll |
| `adjust_print` | Brightness, contrast, warmth, green or magenta, red or cyan, saturation |
| `set_style` | `natural`, `warm`, `vivid` or `soft` |
| `set_film` | Corrects the kind of film and converts again |
| `frame_photo` | Finds the picture, crops, turns, mirrors |
| `remove_dust` | Repairs dust, hairs and scratches, or takes the repair off |
| `correct_fading` | Corrects aged film |
| `reset_colors` | Back to what was measured |
| `undo`, `redo` | The last edit |
| `split_scans` | Makes a photo of each picture on a scan of several, such as a strip of film |
| `open_photo` | Puts a photo on screen |
| `select_photos` | Chooses the photos that edits and the export reach |
| `mark_checked` | Takes the marks off photos the person approved |
| `export_photos` | Saves finished photos as downloads |

A usual run: `read_roll`, then `measure_photos` for all of them; small steps with
`adjust_print` for photos that stand out (5 shows, 15 is a lot); measure again; show the
doubtful ones with `open_photo` and let the person decide; `export_photos`.

## Adding one

Give a command in `studioCommands.js` an `about` and an `input` schema. `unavailable`
returns the reason why it cannot run now. `src/app/pageTools.js` publishes the commands
with an `about`; builds for the command line leave them out, since that has its own
bridge (`src/app/agentStudio.js`). `pageTools.test.mjs` checks the table above.
