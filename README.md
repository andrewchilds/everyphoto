# Photomap

Local web app that indexes folders of photos, tags each one with on-device ML, and lets you browse
by tag, date, recognised text and location. Source folders are only ever read, unless you ask
for a photo's file to be deleted.

Requires macOS on Apple silicon, Xcode command line tools, Node 24+ and pnpm.

## Setup

```sh
pnpm install
pnpm setup      # builds the Swift Vision helper, downloads the face model (~170 MB)
pnpm start      # builds and serves on http://127.0.0.1:5174
```

`pnpm dev` runs the same app with hot reload. Add folders on the Library page.

## Features

- **Tags** with types: `person`, `theme` (scenes, events, activities), `object`, and `text`
  (document kinds, plus `has text`), and `color` (the colors that dominate a photo). Filter by
  any combination; colors also have swatches on the Photos page.
- **People**: faces are clustered automatically as "Unnamed N". Name a group on the People page;
  giving two groups the same name merges them. Fix a single face from the photo viewer.
- **Dates**: all time, last 30 days, last 12 months, any year, or a custom range.
- **Text search** over text recognised in photos.
- **Location**: filter to a circle drawn on a map, or browse piles of photos on the Map page.
- **Remove from index**: hide a photo from the ⋯ menu in the photo panel. The file stays on disk
  and the photo stays hidden across rescans; "Restore removed" on the Library page brings them
  all back. The same menu can also move the photo's file to the Trash.
- **Select several photos**: tick a photo's corner, shift-click to take everything in between,
  or select every photo the filters match. Then add a tag (new ones are themes unless typed as
  `object:name` or `text:name`), remove a tag, add them to or remove them from a collection, or
  remove the photos as above.
- **Collections**: groups of photos you put together, from the photo panel or a selection.
  Create, rename and delete them on the Collections page. The star in the photo panel puts a
  photo in the built-in Starred collection. Find similar, on a collection, lists the photos outside
  it that look most like the ones in it, closest first, to pick from and add.

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| Scanner and queue | `src/lib/server/worker.ts` | Walks folders, queues photos, runs one at a time |
| Vision helper | `helper/main.swift` | Apple Vision classification, OCR, face detection; dominant colors; EXIF date and GPS; thumbnails |
| People | `src/lib/server/faces.ts` | ArcFace embeddings (ONNX Runtime) and clustering |
| Queries | `src/lib/server/query.ts` | Filtering, facets, map clusters |
| UI | `src/routes`, `src/lib/components` | SvelteKit pages |

Data lives in `~/Library/Application Support/photomap` (SQLite plus thumbnails and face crops).
Set `PHOTOMAP_DATA` to use another directory.

## Indexing speed

Set on the Library page, alongside pause and resume.

| Mode | Behaviour | Rough rate |
| --- | --- | --- |
| Gentle (default) | macOS background priority | 20 photos/min |
| Balanced | Normal priority, short pause between photos | |
| Fast | No pause | 350 photos/min |

## Notes

- Zero-byte files (cloud placeholders such as Dropbox online-only files) are listed as not
  downloaded and analysed once they are. A photo made online-only after it was analysed stays
  in the index with its tags, people and thumbnail; only the full-size image is unavailable
  until the file is downloaded again. Folders are rescanned every 15 minutes.
- Map tiles load from OpenStreetMap. This is the only network traffic; photos and metadata stay
  on the machine.
- The face model is InsightFace `buffalo_l` (`w600k_r50.onnx`), licensed for non-commercial use.
- Videos are ignored.

## License

MIT; see `LICENSE`. This covers the code in this repository. The face model is downloaded
separately and keeps its own non-commercial license.
