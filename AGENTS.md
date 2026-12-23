# AGENTS.md

Everyphoto is a local, single-user macOS app: SvelteKit 3 (Svelte 5 runes, TypeScript) with
better-sqlite3, a Swift CLI helper using Apple Vision, and ONNX Runtime for face embeddings.
See `README.md` for features.

## Commands

```sh
pnpm check          # type-check; run after every change
pnpm dev            # dev server on 127.0.0.1:41733
pnpm start          # build, then serve on 127.0.0.1:41733
pnpm build:helper   # recompile helper/main.swift into bin/everyphoto-vision
pnpm fetch:model    # download models/w600k_r50.onnx
pnpm build:app      # build and sign dist/Everyphoto.app
pnpm notarize:app   # notarize it and make the disk image; uploads to Apple, so ask first
```

There is no test suite. Verify changes by running the app and exercising the API and pages.

## Hard rules

- **Never write to, rename or delete anything in a library folder.** Source photos are opened
  read-only. All derived files go under the data directory. The one exception is `moveToTrash`
  in `files.ts`, which moves photos to the Trash when the user confirms "Remove from index and
  delete file" on one, or on the photos they selected. `trashPhotos` in `worker.ts` is its only
  caller. Do not add others or delete files outright.
- **Do not test against the user's real data or running instance.** Use a scratch data directory
  and port 38417, which is kept for this:
  `EVERYPHOTO_DATA=/some/scratch/dir pnpm exec vite dev --host 127.0.0.1 --port 38417 --strictPort --bypass-lock`
  (`--strictPort` so a taken port fails instead of moving to the next one; `--bypass-lock` because
  Vite refuses a second dev server for the same project; set `EVERYPHOTO_HELPER` to try a helper
  build without replacing `bin/everyphoto-vision`.) Port 41733 is the user's instance and 5199 is the
  demo server in `~/Projects/everyphoto-demo`; both run this repo's dev code, so edits hot-reload
  into them.
- The README's pictures in `docs/screenshots/` are made by `node shots.mjs` in
  `~/Projects/everyphoto-demo/scripts`, from the demo library, its saved index and cached map
  tiles, on a server of its own on port 5198. Run it again after a change to how the Photos, Map,
  Collections, People, Trips or Today page looks.
- **`dist/Everyphoto.app` opens the user's real data too**, and on port 41734. To try a build, give
  it a scratch directory and stop it by the PID you started:
  `EVERYPHOTO_DATA=/some/scratch/dir dist/Everyphoto.app/Contents/MacOS/Everyphoto`, or
  `open -n --env EVERYPHOTO_DATA=/some/scratch/dir dist/Everyphoto.app`. `pnpm dev` defaults to
  `~/Library/Application Support/everyphoto-dev`; `pnpm start` and the app default to the real one.
- **Do not run `vite build` while a `pnpm start` instance is running.** adapter-node always writes
  to `build/`, which replaces files under the live server.
- **Do not `pkill` `everyphoto-vision`.** It may belong to the user's instance, and killing it marks
  the in-flight photo as failed. Stop your own server by the PID you
  started, never by whatever is listening on a port; its helper exits with it.
- The server binds to 127.0.0.1 only. Keep it that way.

## Conventions and gotchas

- Imports use the `#lib/` alias with a file extension: `'#lib/server/db.ts'`,
  `'#lib/components/TagChip.svelte'`. Relative imports inside `src/lib/server` omit it.
- SvelteKit 3: `goto` takes `{ replace, reset }`, and `page.url.searchParams` is read-only (copy
  with `new URLSearchParams(page.url.search)`). Check `node_modules/@sveltejs/kit/types` before
  assuming older APIs.
- SSR is off (`src/routes/+layout.ts`). Pages fetch from `/api/*` in the browser.
- The DB connection and worker are singletons on `globalThis` so they survive HMR. Changes to
  `db.ts` (schema, SQL functions) or the worker loop need a server restart to take effect.
- Schema changes: add an idempotent migration in `open()` in `db.ts` (see the `lat`/`lon`
  columns). Existing databases must keep working; backfill in the worker if needed.
- `photos.rel_path` is the path below the photo's library folder (`roots.path`) and is unique with
  `root_id`, so an index still holds when a library folder is somewhere else. For the file itself,
  select `FILE` from `db.ts`: SQL for the whole path, in a query of `photos` under that name. Only
  the scan in `worker.ts` reads `rel_path` as it is stored (and `IS_VIDEO`, for the extension). One
  library folder can't be inside another (`/api/roots`), or its photos would be indexed twice.
  `relativePaths` in `db.ts` makes the table again for a database from 1.0.0 or before, where the
  column was `path` and held the whole path. It has a new name so that those builds fail on a
  newer database, and don't drop every photo as gone. The keys of the trip suggestions the user
  turned down hold a folder's path the same way.
- Photo filter state lives in the URL (`tags`, `not`, `range`, `from`, `to`, `q`, `geo`, `collection`, `trip`, `day`, `similar`). Add new
  filters to `parseFilter` and `where` in `query.ts` so photos, facets and map queries all honor
  them. `parseFilter` is async, because of `similar`.
- `?sort=` is the order of the results (`SORTS` and `sortFor` in `timeline.ts`, `order` in
  `query.ts`): `newest` and `oldest` by `taken_at`, `size` by file size, and `closest`, by likeness
  to the `similar` filter's photo, which is offered only with that filter and is the order then
  unless another is asked for. Without `similar` the default is `newest`. The Sort menu in the view
  bar leaves the default out of the URL. `listPhotos`, `listPhotoIds` and `listTimeline` all order
  with `order`, so an index means the same photo in each; keep it that way. An order that isn't by
  date has no months: the outline is one group, `all`, and the page shows no headings, Group menu
  or date list.
- The Photos page is virtualized. `/api/photos/timeline` returns one character per matching photo
  (`listTimeline` in `query.ts`), `src/lib/timeline.ts` lays the whole grid out from that, and the
  page fetches photo rows from `/api/photos?offset=` only for rows near the viewport. Keep the
  shape encoding in `query.ts` and `timeline.ts` in sync, and `HEAD`/`GAP` in `timeline.ts` in sync
  with the `.month h2` height and tile gap in the page's CSS. "Group" in the view bar
  (month, year or none; kept in `localStorage`) merges the months on the client with `groupMonths`,
  so `layout.months` holds groups; the date list and `activeKey` still work from the raw months. Photos are addressed by their index
  in the result set, so anything that changes the result set must go through `load()`.
- The Photos page has two bars that stay at the top: the search row (`.filters`: the Filter menu,
  with Date and Color opening beside it and Location… opening the dialog, then the search box),
  and under it the view bar (`.viewbar`: the count, Sort, Group, the thumbnail size and the three view
  buttons). The "Narrow by" chips between them scroll away. The grid's sticky headings and the
  slideshow start below both (`barsHeight`).
- The Photos page has three views, chosen with the buttons in the view bar and kept in `?view=`: the photo grid
  (no value), `slideshow`, and `faces`, the face grid, which needs exactly one person in the filter.
  `view=faces` changes the query; `view=slideshow` doesn't, so the page reloads on a change to
  `filterKey` (the query string it sends), not to the URL. The slideshow (`SlideshowView.svelte`)
  replaces the grid with a dark stage fixed under the filter bar: the photo at `slideIndex` fading
  in over the one before (a step to a neighbor made by hand slides it in from that side as well; the
  slideshow's own changes and jumps only fade), its thumbnail shown at full size until `/api/photos/<id>/image` arrives,
  and a strip of thumbnails laid out by index (`THUMB`/`STEP`, in sync with its CSS) that draws only
  the ones near the part on screen. Next to play and pause is the time
  each photo stays up (`SPEEDS`, kept in `localStorage`): a select lying unseen over a label that
  counts down to the next photo. The last button in that row, or F, puts the slideshow's own element
  in full screen (the Fullscreen API; the app's web view has `isElementFullscreenEnabled`), where the
  photo has the screen to itself: the arrows are unseen and take a fifth of the screen each side, the
  bar and the strip (`.panel`) slide up while the pointer is within `EDGE` of the bottom or over them,
  and the pointer is hidden after `IDLE` ms still. The shelf is outside that element, so going to
  full screen closes it and Details leaves full screen. It reads the same chunks as the grid through `photoAt` and
  `ensureRange`, and fetches the image of the photo on show and the next one only. With the shelf
  open, `openIndex` and `slideIndex` move together (`showSlide`) and the slideshow waits. Leaving
  it scrolls the grid to the photo it was on (`returnTo`). `?photo=<id>` with `view=slideshow`
  starts it on that photo: `load` finds the photo's index from `/api/photos/ids` and takes the
  parameter off the URL.
- `?day=MM-DD` filters to photos taken on that day of any year, shown as a date chip.
- `?not=3,4` leaves out photos with any of those tags. A tag's chip in the search box turns it round
  when clicked, and "-dog" or "-person:eli" typed there suggests tags to leave out; words starting
  with "-" are never searched as text. The search box also suggests "On this day" and "Starred",
  as tags with ids below any trip's, and the Tags page lists those two above the tags (people are
  on the People page only).
- `taken_at` is local wall-clock text (`YYYY-MM-DDTHH:MM:SS`), compared as a string.
- A selection on the Photos page is a set of photo ids, which can include photos that aren't
  loaded: shift-click and "Select all" get ids from `/api/photos/ids`. Bulk actions post the ids
  to `/api/photos/tags` and `/api/photos/remove`.
- Tags the user adds have `photo_tags.manual = 1` and survive the photo being analyzed again
  (`clearAnalysis` in `worker.ts`). Only `theme`, `object` and `text` tags are added or removed by
  hand (`tags.ts`). A tag the analysis found and the user removed comes back if the photo is
  analyzed again.
- Collections are groups of photos the user makes by hand (`collections`, `collection_photos`;
  `src/lib/server/collections.ts`). Starred is the row with id `STARRED` (`src/lib/collections.ts`),
  created with the table; it can't be renamed or deleted, and the star in the shelf toggles a
  photo's place in it. Membership survives a photo being analyzed again and is dropped when the
  photo is removed from the index. `?collection=<id>` filters the Photos page; changes go through
  `/api/photos/collections`, for one photo or a selection.
- Trips (`src/lib/server/trips.ts`, the `trips` table) are derived from the photos that have a
  position, from GPS or given (below), and a date from the file. Home in a given month is the grid cell with photos in the most
  different months of the two years around it, plus any second place there nearly as often; runs of
  photos further than `HOME_KM` from every home are trips if they last `MIN_HOURS` or went
  `DAY_TRIP_KM` away. A trip is the time from its first photo to its last, so `?trip=<id>` matches
  every photo taken in it, located or not. `refreshTrips` recomputes them when `listTrips` is called and the located photos
  have changed (a signature in `settings`; raise `VERSION` after changing the rules), and a
  recomputed trip takes over the row of the one it overlaps, which keeps its id and the user's
  `custom_name`. Names come from `places.ts`, a reverse geocoder over `places.tsv` (GeoNames towns
  of 5,000 people or more, built by `scripts/build-places.mjs`, imported with `?raw` so it is part
  of the server bundle). Nothing about trips may call a network geocoder. On the Photos page a trip
  is suggested in the search box as a tag with a negative id and type `trip`. The shelf's See also
  links to the trip a photo was taken on (`tripAt`, `trip` in the photo's detail). "Not a trip" in a
  card's menu sets `trips.hidden`, which a recomputed trip keeps with the row: `listTrips` leaves
  hidden trips out (so the search box and Today do too), `?trip=<id>` still works for one, and the
  Trips page lists them at the bottom with "Show again". The Trips page has two views, kept in
  `localStorage`: the cards, and a timeline (`TripTimeline.svelte`) with the months once across the
  top and a row for each year, one without trips a slim dashed row. Each trip is a pill, a photo
  and its name, at the day it started; near the end of the row the pill runs back from there. The
  pills are laid out in pixels from the row's width, a name's width measured on a canvas: one that
  would run into another goes in a second lane and the row grows, and a run of three or more that
  two lanes can't hold becomes one pill ("3 trips") that opens a list of them. Keep `PILL`, `LANE`,
  `CHROME`, `PILE_CHROME` and `FAN` there in sync with its CSS.
- A photo's `lat` and `lon` are from its file unless `photos.geo_src` says otherwise: `manual` for
  one the user gave it ("Set location…" on a selection, `SetLocationDialog.svelte`,
  `/api/photos/location`, `positions.ts`) and `folder` for one that came with a suggested trip.
  Only photos without a position from the file can be given one, and the worker keeps a given
  position when it analyzes the photo again unless the file turns out to have its own
  (`storePosition`). Given positions count for trips, the map and `?geo=` like any other, but not
  for where home is (`homeFinder`). The shelf ends with Location: a small map with a pin (`pinMap`
  in `PhotoShelf.svelte`), the town from `placeAt` (`place` in the photo's detail) and, for a photo
  whose position isn't from its file, the same dialog for that one photo, starting at the position
  it has, and "Remove location". Places are chosen by name with `PlaceSearch.svelte`, from
  `searchPlaces` in `places.ts`: towns, and regions and countries put at their biggest town.
- "Possible trips" on the Trips page (`TripSuggestions.svelte`, `src/lib/server/suggest.ts`,
  `/api/trips/suggestions`) are worked out from folder names and nothing else: every folder of
  photos without a position gets the place its name, or the nearest folder's above it, names
  (`placesNamed`; the place of that name with the most people, then `cohere` for a run whose
  other folders agree on somewhere else), and the runs of those that `possibleTrips` in `trips.ts`
  would call trips are suggested, unless a trip already takes in that time. Nothing is stored
  until "Create trip": `makeTrip` gives the photos their positions, with the places the user
  changed in the dialog, the trips are recomputed and the new one gets the folder's name as its
  `custom_name`. "Not a trip" adds the suggestion's key to `trips.dismissed` in `settings`.
  Removing the positions ("Set location…", "Remove location") takes the trip away again.
- Today (`/today`, `src/lib/server/today.ts`, `Slideshow.svelte`) is a set of slideshows picked
  for a day: photos from 1, 3, 5 and 10 years ago (the week around the day when the day itself has
  fewer than `THIN_DAY`), from this day in the years those don't show, one named person, one
  trip and one collection, and Random, a handful from the whole library. Nothing is stored. Every pick is a hash of the date and an id, so a day
  gives the same answer each time it is asked and a new photo changes at most one pick; keep it
  free of `Math.random()` and the clock. The browser sends its own date as `?date=`. Videos are
  left out. The page counts a `tick` up every `HOLD` ms and each slideshow moves on `STAGGER` ms
  after the one before it, so they change together in a ripple; one whose next photo hasn't loaded
  sits that change out. A card is two columns wide when most of its photos are wider than they are
  tall, and every photo covers the card's picture area. A click on a slideshow's photo opens the section's `href` (the Photos page filtered
  to what it was picked from; `?day=` for On This Day) with `view=slideshow&photo=<id>`. The Photos page
  shows everything the filter matches, so more than the section counts: videos, and for On This Day
  the years that have a slideshow of their own. A slideshow shows a photo's thumbnail until `/api/photos/<id>/image` arrives over it, and loads that for the photo on show
  and, once it has arrived, the ones either side only; for an online-only photo with Dropbox connected it downloads the original.
- "Find similar" on a collection (`/collections/<id>/similar`, `src/lib/server/similar.ts`) ranks
  the photos outside it by cosine similarity to the member each is most like, using Vision feature
  prints: unit-length float32 vectors in `photo_prints`, one per photo. The helper always takes a
  print from a thumbnail-sized image, so prints made during analysis and prints backfilled from
  stored thumbnails (`print_scanned`, `printOnly` jobs) are comparable; keep it that way, and keep
  the request's revision pinned. The search is brute force in JS, with large collections thinned
  to `MAX_SEEDS` members. "Visually similar photos" under See also in the shelf opens the Photos
  page with `?similar=<photo id>`, a filter like any other, shown as a chip with the photo's
  thumbnail: the photo itself and the ones that look like it (`similarTo`), which are those that
  score `MIN_SCORE` or more against it, at least the closest `AT_LEAST` and at most `AT_MOST`.
  The same search (`rank`) as Find similar. The results are closest first unless `?sort=` says otherwise.
  `parseFilter` waits for the matches and `where` takes their ids as a JSON array; they are kept
  for `KEEP_MS`, since one page load asks for them several times. `/api/photos/timeline` adds
  `similar`, which says whether the photo has a print and how many photos are still without one.
  The shelf leaves the button out for a video, which has no print.
- People are tags of type `person`; `faces.tag_id` is the source of truth and `photo_tags` person
  rows are derived from it. A row of `faces` holds an embedding and fills a database page, so a
  query over many faces should be answered from an index alone, as `listPeople` is from
  `faces_person`. A card on the People page is a square: a named person's best face, or for an
  unnamed one their best four in a 2x2 grid (the best alone when there are fewer than four). Call `invalidateCentroids()` after any change to face assignments.
  While the Photos page's filter has a person nobody has named (`auto = 1`), a form above the
  grid names them through `/api/people/<id>`; a name that is already somebody's merges the two,
  and the filter follows to the person that is left.
- A face has two crops, both aligned to the ArcFace template by the helper: the 112px one the
  face model reads, which is never stored, and the one in `FACE_DIR` that the pages show, the same
  with `facePad` pixels more on every side. Faces cropped before that (`photos.faces_cropped = 0`)
  are cropped again by the worker from the photo itself with a `facesOnly` job, which gives Vision
  the stored boxes. An online-only photo in the Dropbox folder is cropped again the same way once
  nothing is `pending` or `offline`, from a download of its original that is then deleted
  (`recropRemote`); without Dropbox connected it keeps the tight crops and the flag, so it is
  cropped again if its file is downloaded. Every pass of the worker's loop has to `await` something: one
  that doesn't holds up the whole server, which is how a backfill that skipped rows without
  waiting once kept the app from starting.
- `photos.online_only` is 1 while the file is a zero-byte cloud placeholder. Status `offline`
  means a placeholder that was never analyzed; an analyzed photo whose file becomes a placeholder
  stays `done` and keeps its stored `size` and `mtime`, so downloading it again doesn't re-analyze
  it. Never read the source file of an `online_only` photo; use the thumbnail or cached preview.
- Connecting Dropbox (`src/lib/server/dropbox.ts`, `/api/dropbox`) is OAuth with PKCE and no secret,
  with Everyphoto's own app key (`APP_KEY`) or one of the user's (`dropbox_app_key` in `settings`,
  as the tokens are). With Everyphoto's, Dropbox sends the browser back to `/api/dropbox/callback`,
  which is registered with the key as a redirect URI for 127.0.0.1 on ports 41734 and 41733 only
  (`REDIRECT_PORTS`); on another port, and with the user's key, Dropbox shows a code that the user
  pastes. In the app that page is opened by the user's browser, which has no token cookie, so it
  is the one path `hooks.server.ts` lets through without it: `finishConnect` checks the `state`
  that `beginConnect` made, and the page stands by itself. Keep it the only one.
- With Dropbox connected, the worker takes `offline` photos under the Dropbox folder
  once nothing is `pending`: `analyzeRemote` downloads the original to `DOWNLOAD_DIR`, analyzes it
  and deletes the download, keeping no preview. The downloads run ahead of the helper: `fetch` keeps the next
  `REMOTE_AHEAD` under way or waiting in `DOWNLOAD_DIR`, and logs a `[remote]` line of timings per photo. The row ends up `done` with `online_only = 1`. The
  image endpoint fetches the original again when such a photo is opened (`viewableOriginal`) and
  keeps it in `ORIGINAL_DIR` for a day; `pruneOriginals` runs with the rescan. One that Dropbox can't provide becomes `error`, and "Retry failed" sets it back
  to `offline`. The app asks for `files.content.read` only; keep it read-only. To try it without an
  account, set `EVERYPHOTO_DROPBOX_API` to a stand-in server and `EVERYPHOTO_DROPBOX_FOLDER` to a
  folder of zero-byte files.
- A photo the user removes keeps its row as a tombstone (`status = 'removed'`, analysis and cached
  files cleared) so rescans don't re-add the file. The scan drops the row once the file is gone.
  Anything that writes analysis results must skip removed rows. Deleting the file as well
  (`trashPhoto`) drops the row outright.
- Videos (`VIDEO_EXTENSIONS` in `src/lib/video.ts`) are rows in `photos` like any other, told
  apart by extension (`isVideo`, and `IS_VIDEO` in `query.ts` for SQL). A job with `video: true`
  has the helper write the frame one second in as the thumbnail and as the preview in `PREVIEW_DIR`, and
  return only size, date and position: no tags, faces, text, colors or feature print. The image
  endpoint serves that preview, since nothing but the helper can read a frame. The shelf plays a
  video from `/api/photos/<id>/video`: the file itself with range requests (`serveRange`), or for an
  online-only one with Dropbox connected a redirect to a temporary Dropbox link (`temporaryLink`),
  so the browser streams it and nothing is downloaded. `playable` in the photo's detail says which
  videos have either.
- Derived files are kept small (`src/lib/server/derived.ts`). Thumbnails are JPEGs at quality 0.5
  and video stills at 0.6; the qualities are in both `derived.ts` and `helper/main.swift`, so keep
  them in sync. `recompressDerived` rewrites older, heavier files once per data directory with
  `sips`, recorded in `settings`. Previews of photos (the JPEG copies of HEIC and the like) are
  deleted a day after they were made by `prunePreviews`, which runs with the rescan; video stills
  stay, since making one again for an online-only video means downloading the video. The Library
  page shows the size of the data directory from `/api/storage`.
- The macOS app is `app/main.swift`, a window with a `WKWebView`, compiled with `swiftc` like the
  helper; there is no Xcode project. `scripts/build-app.sh` puts the bundle together: the
  adapter-node build (written into the bundle through `EVERYPHOTO_BUILD_OUT`, never to `build/`),
  `better-sqlite3`, `onnxruntime-node` and `onnxruntime-common` copied from `node_modules` and
  stripped to darwin-arm64, the official Node binary of the version that runs the build, the
  helper and the model. A new runtime dependency with a native part has to be added to that
  script; the script ends by loading the native modules with the bundled Node. The shell starts
  the server with `EVERYPHOTO_HELPER`, `EVERYPHOTO_FACE_MODEL`, `EVERYPHOTO_APP` and
  `EVERYPHOTO_TOKEN` set. `hooks.server.ts` refuses requests without the token cookie when the
  last is set, and exits when stdin closes when `EVERYPHOTO_APP` is, which is how the server goes
  away if the app is killed. Server code must not depend on `process.cwd()` without an override
  like those. The port stays 41734 because `localStorage` belongs to the origin. A web view shows
  no `confirm()` or `window.open` by itself: the shell's `WKUIDelegate` methods do that, and
  links to other sites open in the browser.
- The helper speaks JSON lines over stdin/stdout, one job at a time. After editing
  `helper/main.swift`, run `pnpm build:helper` and restart the server.
- Vision label to tag-type mapping is in `src/lib/server/labels.ts`.
- Colors are tags of type `color`. The helper names them (`colorName` in `helper/main.swift`);
  the names, swatches and tagging thresholds are in `src/lib/colors.ts`. Keep the two in sync.
- Leaflet creates its own DOM, so style it with `:global(...)` selectors. Use Leaflet 1.9, not 2.x.
- Cards on the Collections, Trips and People pages take their title from `CardTitle.svelte`: the
  name as a link, and an ellipsis menu with Rename (the name becomes a text box until Enter, a
  click elsewhere or Escape) and, where there is one, Delete, which asks for a second click in the
  menu. Put a card's actions in that menu.
- American English spelling everywhere: page text, comments, identifiers and these notes (color,
  analyze, center, license). Two names stay as they are: the `photos.analysed_at` column, which
  databases already have, and `harbour` in `labels.ts`, which is Vision's own label. The gray color
  tag was `grey`; `open()` in `db.ts` renames it, and `dominantColors` still takes `grey` from a
  helper built before the change.
- UI: plain CSS with the color tokens defined in `src/routes/+layout.svelte`; support light and
  dark. No CSS framework. The fonts are Figtree and, for titles (`--display`), Bricolage Grotesque,
  from the `@fontsource-variable` packages, so nothing is fetched. `button.btn` (with `.primary`),
  `.segments` and `.page-head` are global. Icons are `@lucide/svelte` at `strokeWidth={1.75}`.
- The navigation is a sidebar in `+layout.svelte`, and a bar across the top in a window narrower
  than `NARROW`. A page's sticky or fixed bars keep clear of it with `--header-h` (the top bar's
  height, 0 beside a sidebar) and `--sidebar-w`, and undo main's padding with `--main-pad-top` and
  `--main-pad-x`. Today, Collections and Trips start with `SearchField.svelte`, which opens the
  Photos page with what was typed as `?q=`.
- `TagChip.svelte` is a pill with the tag's name and no type: `soft` for a filter in effect or a
  tag a photo has, an icon for a collection, trip, date or place, and `face` for a person's face.
- The logo is three photos thrown in a pile, two landscape and one portrait, drawn three times
  from the same numbers: the sidebar's SVG in `+layout.svelte`, `src/lib/assets/favicon.svg` and
  `app/icon.swift`, which makes the app's icon at build time. Change them together, and with them
  `docs/wordmark.svg` and `docs/wordmark-dark.svg`, the README's title: the favicon beside the name
  set as the sidebar sets it (Bricolage Grotesque, weight 600 at 19px), as outlines, since an SVG
  in a README can't load a font. The two differ only in the color of the name.
- `bin/`, `models/` and `build/` are generated and git-ignored.
- The app used to be called Photomap. `db.ts` keeps using `~/Library/Application Support/photomap`
  and `photomap.db` when they exist and still reads `PHOTOMAP_DATA`, and `+layout.svelte` moves the old `photomap.*` `localStorage`
  keys to `everyphoto.*`.
