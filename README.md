<h1>
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/wordmark-dark.svg">
		<img src="docs/wordmark.svg" width="292" height="64" alt="Everyphoto">
	</picture>
</h1>

Everyphoto is a Mac app for browsing and searching every photo you've ever taken, without keeping them all on your disk. It indexes your photo folders where they are, including photos kept online-only in Dropbox, and never changes your files.

I made it to free up 100+ GB on my Mac and still find photos by trip and by person, without Finder, Apple Photos or paying for iCloud on top of Dropbox.

There is no telemetry, and all image processing happens on your computer. The only network traffic is map tiles from OpenStreetMap and, if you connect it, downloads from your Dropbox account.

## Product Tour

The pictures below are from a demo library of public-domain photos from Wikimedia Commons.

### Today page

New slideshows picked every day to keep an element of surprise.

![The Today page](docs/screenshots/today.jpg)

### Photos page

Your whole photo library lives here. You can narrow it by date, by people, scenes, objects and colors, or by text that appears in the photo. You can do bulk actions on photos as well.

![The Photos page](docs/screenshots/photos.jpg)

Click a photo to open its panel: the photo, the people and tags found in it, and links to the trip it was taken on, photos from nearby or the same day, and photos that look like it.

![A photo's panel open on the Photos page](docs/screenshots/shelf.jpg)

### Map

Photos pile up around where they were taken. Zooming in creates more piles. Click on a pile to see all of the photos from that pile on the Photos page.

![The Map page](docs/screenshots/map.jpg)

### People

Faces are grouped automatically. Name a group once and every photo of that person is a click away.

![The People page](docs/screenshots/people.jpg)

### Collections

Albums you put together yourself, plus Starred for favorites. Find similar suggests photos that
look like the ones already in a collection. Any photo's panel has the same for that one photo, under
See also.

![The Collections page](docs/screenshots/collections.jpg)

### Trips

Everyphoto works out where home is from where your photos keep coming back to, finds the times
you were away, and names each one after where you went ("Lisbon & Porto 2012"). See them as
cards or on a timeline with a row for each year, and take the ones that weren't trips off the list.

Older photos have no GPS position, so they make no trips by themselves. Where their folders are
named after places ("2010 - european vacation/01_rome"), the Trips page offers to make a trip of
them, with each folder's photos put at the town it names. You can also select photos and say
where they were taken, by a place's name or a click on a map. The files are not changed.

![The Trips page](docs/screenshots/trips.jpg)

## Why not Apple Photos or Immich?

Both need your photos on your disk or in their storage. Apple Photos keeps originals off your Mac only through iCloud; Immich needs a server and files it can read. Everyphoto indexes photos that stay online-only in Dropbox, with no server and no import. Your files stay as plain folders and are never modified.

## Install

Requires macOS 14 or later on Apple silicon.

### Download the app

1. Download `Everyphoto-<version>.dmg` from the
   [latest release](https://github.com/andrewchilds/everyphoto/releases/latest).
2. Open it and drag Everyphoto to Applications.

The app is signed and notarized, and has everything it needs inside it.

### Run from source

Also requires Xcode command line tools, Node 24+ and pnpm.

```sh
pnpm install
pnpm setup      # one-time: builds the photo analyzer and downloads the face model (~170 MB)
pnpm start      # serves on http://127.0.0.1:41733
```

`pnpm build:app` makes `dist/Everyphoto.app` from the source.

### First run

Add your photo folders on the Library page. Indexing runs gently in the background by default;
the same page can speed it up or pause it.

## Dropbox

To index online-only photos without downloading them into your Dropbox folder:

1. On the Library page, choose Connect Dropbox.
2. Approve Everyphoto on the Dropbox page that opens in your browser. It asks to read files and
   nothing else.

To use a Dropbox app of your own instead, open "Use your own app key" there: create an app with
scoped access to your full Dropbox at <https://www.dropbox.com/developers/apps>, tick
`files.content.read` under Permissions and submit, paste its app key, and paste back the code
Dropbox shows when you approve it.

Each photo is downloaded once to be analyzed, then the copy is deleted. The files in your Dropbox folder stay online-only.

## License

MIT. The face model is downloaded separately and is
licensed for non-commercial use. Trip names come from [GeoNames](https://www.geonames.org/) data,
licensed CC BY 4.0.
