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

`pnpm dev` runs the same app with hot reload, on a library of its own (see [How it works](#how-it-works)).
Add folders on the Library page.

## macOS app

```sh
pnpm build:app      # dist/Everyphoto.app
pnpm notarize:app   # notarizes it and makes dist/Everyphoto-<version>.dmg
```

`Everyphoto.app` is the same server in a window of its own, with Node, the Vision helper and the
face model inside the bundle, so it runs on a Mac with none of the above installed (Apple silicon,
macOS 14 or later). It uses the same data directory as `pnpm start`; run one or the other, not both.

The build signs with the Developer ID Application certificate in your keychain, or the one named
in `EVERYPHOTO_SIGN_IDENTITY`. Without one it signs ad hoc, which runs on the Mac that built it.
Notarizing needs `notarytool` credentials stored once under the name `everyphoto-notary` (the
command is at the top of `scripts/notarize-app.sh`).

The server listens on 127.0.0.1:41734 and answers only the app's own window, which holds a token
made at each launch. Its output goes to `~/Library/Logs/Everyphoto/server.log` (Help > Show Server
Log). To work on the UI inside the app's window, point it at a dev server:
`open dist/Everyphoto.app --args -devURL http://127.0.0.1:41733`.

## Features

- **For You**: a page of slideshows that changes once a day. Photos from one, three, five and ten
  years ago, from this day in the other years, and of one person you have named, one trip and one
  collection, each fading from one photo to the next.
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
- **Trips**: times away from home, found from where and when photos were taken and named after
  where they went ("Lisbon & Porto 2012", "Europe 2012"). Home is wherever the photos keep coming
  back to, month after month, and follows you if you move. A trip holds every photo taken while
  it lasted, with or without a position. Browse them on the Trips page, rename them there, or
  type `trip:` in the search box.
- **Dropbox**: index online-only photos without downloading them into the Dropbox folder. See
  [Dropbox](#dropbox).

## Screenshots

The app on a demo library of 362 public-domain photos from Wikimedia Commons.

**Photos.** Every photo on one timeline, with search, filters and the tags the results share.

![The Photos page](docs/screenshots/photos.jpg)

**Map.** Photos with a GPS position, piled up where they were taken.

![The Map page](docs/screenshots/map.jpg)

**Collections.** Groups of photos you put together, and Starred.

![The Collections page](docs/screenshots/collections.jpg)

**People.** Faces grouped automatically; name a group to make it a person.

![The People page](docs/screenshots/people.jpg)

## How it works

| Part | Where | What it does |
| --- | --- | --- |
| Scanner and queue | `src/lib/server/worker.ts` | Walks folders, queues photos, runs one at a time |
| Vision helper | `helper/main.swift` | Apple Vision classification, OCR, face detection; dominant colors; EXIF date and GPS; thumbnails |
| Dropbox | `src/lib/server/dropbox.ts` | Sign-in, and downloads of online-only originals |
| For You | `src/lib/server/foryou.ts` | Picks the day's slideshows |
| People | `src/lib/server/faces.ts` | ArcFace embeddings (ONNX Runtime) and clustering |
| Queries | `src/lib/server/query.ts` | Filtering, facets, map clusters |
| Trips | `src/lib/server/trips.ts`, `places.ts` | Finds home and the trips away from it; names them from an offline list of towns |
| UI | `src/routes`, `src/lib/components` | SvelteKit pages |
| macOS app | `app/main.swift`, `scripts/build-app.sh` | A window with a web view; starts and stops the server |

Data lives in `~/Library/Application Support/everyphoto` (SQLite plus thumbnails and face crops).
`pnpm dev` uses `~/Library/Application Support/everyphoto-dev` instead, so that work on the app
doesn't touch the real library. Set `EVERYPHOTO_DATA` to use another directory. The app used to be called Photomap: if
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
- Trips are named from a list of towns, regions and countries from [GeoNames](https://www.geonames.org/),
  licensed CC BY 4.0, which is part of the app (`src/lib/server/places.tsv`): no position is sent anywhere.
- The face model is InsightFace `buffalo_l` (`w600k_r50.onnx`), licensed for non-commercial use.
- Videos (`.mov`, `.mp4`, `.m4v`) are listed as a still from one second in, with their date
  and location. They are not tagged or searched for faces and text, and don't play in the app.

## License

MIT; see `LICENSE`. This covers the code in this repository. The face model is downloaded
separately and keeps its own non-commercial license.
