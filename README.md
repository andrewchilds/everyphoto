<h1>
	<picture>
		<source media="(prefers-color-scheme: dark)" srcset="docs/wordmark-dark.svg">
		<img src="docs/wordmark.svg" width="292" height="64" alt="Everyphoto">
	</picture>
</h1>

This app was made so I can finally see, search and explore every photo I've ever taken, in one place on my Mac, without taking up a ton of disk space. Designed to work with Dropbox, so all photos can be kept online-only, but still indexed and explorable like a proper photos app.

With this app, I was able to save 100+ GB of space on my hard drive and finally see photos from trips, of people, make collections, without needing to use Finder or Apple Photos (or pay extra for iCloud storage when I'm already paying for Dropbox).

There is no telemetry - all image processing happens on your computer. The only network traffic is map tiles from OpenStreetMap and, if you connect it, downloads from your Dropbox account.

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

1. At <https://www.dropbox.com/developers/apps>, create an app with scoped access to your full
   Dropbox.
2. Under Permissions, tick `files.content.read` and submit. Everyphoto asks for nothing else.
3. On the Library page, paste the app key into the Dropbox section and choose Connect.
4. Approve the app on the Dropbox page that opens, and paste the code it shows back into
   Everyphoto.

Each photo is downloaded once to be analyzed, then the copy is deleted. The files in your Dropbox folder stay online-only.

## License

MIT. The face model is downloaded separately and is
licensed for non-commercial use. Trip names come from [GeoNames](https://www.geonames.org/) data,
licensed CC BY 4.0.
