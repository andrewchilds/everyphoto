# Everyphoto

Local web app that indexes folders of photos, tags each one with on-device ML, and lets you browse
by tag, date, recognized text and location. Source folders are only ever read, unless you ask
for a photo's file to be deleted.

Requires macOS on Apple silicon, Xcode command line tools, Node 24+ and pnpm.

## Setup

```sh
pnpm install
pnpm setup      # builds the Swift Vision helper, downloads the face model (~170 MB)
pnpm start      # builds and serves on http://127.0.0.1:41733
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
- **Dropbox**: index online-only photos without downloading them into the Dropbox folder. See
  [Dropbox](#dropbox).

## Demo

Screen recordings of the app on a demo library of 362 public-domain photos from Wikimedia Commons.

**Library.** Adding a folder and watching it being indexed.

https://github.com/user-attachments/assets/69d23184-9c49-4d77-8022-cb2ce8ba84c8

**Browse.** The timeline, the date list, thumbnail size and grouping, the photo panel.

https://github.com/user-attachments/assets/1dd890fc-40f2-4083-ba94-02ab08a6ac91

**Search.** Tag search, narrowing by shared tags, color and date filters, text search, the Tags page.

https://github.com/user-attachments/assets/e724afa3-dac1-4874-9121-d23fb197106d

**Map.** Piles of photos on the map, and filtering to a circle drawn on it.

https://github.com/user-attachments/assets/72ba47ab-10bf-47be-80d1-768e0e5d0cd7

**People.** Naming face groups, a person's photos, face mode, naming a single face.

https://github.com/user-attachments/assets/40fb30bf-0ee5-45c9-8aca-c4bb8951f3b6

**Collections.** Starring, making a collection from a selection, Find similar.

https://github.com/user-attachments/assets/e1591991-d918-4edc-ace9-ac9d2ac5e4d1

**Select and edit.** Tagging several photos at once, removing them from the index and restoring them.

https://github.com/user-attachments/assets/15bca7d3-597d-4ded-8a87-a3ae34615b11

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| Scanner and queue | `src/lib/server/worker.ts` | Walks folders, queues photos, runs one at a time |
| Vision helper | `helper/main.swift` | Apple Vision classification, OCR, face detection; dominant colors; EXIF date and GPS; thumbnails |
| Dropbox | `src/lib/server/dropbox.ts` | Sign-in, and downloads of online-only originals |
| People | `src/lib/server/faces.ts` | ArcFace embeddings (ONNX Runtime) and clustering |
| Queries | `src/lib/server/query.ts` | Filtering, facets, map clusters |
| UI | `src/routes`, `src/lib/components` | SvelteKit pages |

Data lives in `~/Library/Application Support/everyphoto` (SQLite plus thumbnails and face crops).
Set `EVERYPHOTO_DATA` to use another directory. The app used to be called Photomap: if
`~/Library/Application Support/photomap` exists and the new directory doesn't, it keeps using the
old one, and `PHOTOMAP_DATA` still works.

## Indexing speed

Set on the Library page, alongside pause and resume.

| Mode | Behaviour | Rough rate |
| --- | --- | --- |
| Gentle (default) | macOS background priority | 20 photos/min |
| Balanced | Normal priority, short pause between photos | |
| Fast | No pause | 350 photos/min |

## Dropbox

Online-only files in a Dropbox folder are empty placeholders, which can't be analysed. With
Dropbox connected, Everyphoto fetches each one's original through the Dropbox API into its own
data directory, analyses it and deletes the copy. The files in the Dropbox folder are not opened,
so they stay online-only, and only a thumbnail is kept on disk.

To connect:

1. At <https://www.dropbox.com/developers/apps>, create an app with scoped access to your full
   Dropbox.
2. Under Permissions, tick `files.content.read` and submit. Everyphoto asks for nothing else.
3. On the Library page, paste the app key into the Dropbox section and choose Connect.
4. Approve the app on the Dropbox page that opens, and paste the code it shows back into
   Everyphoto.

After that:

- Photos on disk are analysed first, then the online-only ones, newest first. Pause and the speed
  setting apply to both. The whole online-only library is downloaded once, a file at a time.
- Opening an online-only photo fetches its original from Dropbox again. That copy is kept for a
  day, so opening it again is quick, and then deleted.
- The Dropbox API cannot make files online-only. Photos already downloaded stay that way until
  you make them online-only in Finder; they stay in Everyphoto when you do.
- The Dropbox section appears when the Dropbox desktop app is installed. Disconnect there to stop.

## Notes

- Zero-byte files (cloud placeholders such as Dropbox online-only files) are listed as not
  downloaded and analysed once they are, or straight away with [Dropbox](#dropbox) connected. A photo made online-only after it was analysed stays
  in the index with its tags, people and thumbnail; only the full-size image is unavailable
  until the file is downloaded again. Folders are rescanned every 15 minutes.
- Map tiles load from OpenStreetMap. Apart from downloads from Dropbox, if you connect it, this
  is the only network traffic; photos and metadata stay on the machine.
- The face model is InsightFace `buffalo_l` (`w600k_r50.onnx`), licensed for non-commercial use.
- Videos (`.mov`, `.mp4`, `.m4v`) are listed as a still from one second in, with their date
  and location. They are not tagged or searched for faces and text, and don't play in the app.

## License

MIT; see `LICENSE`. This covers the code in this repository. The face model is downloaded
separately and keeps its own non-commercial license.
