<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Calendar from '@lucide/svelte/icons/calendar';
	import Check from '@lucide/svelte/icons/check';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Droplet from '@lucide/svelte/icons/droplet';
	import Funnel from '@lucide/svelte/icons/funnel';
	import Image from '@lucide/svelte/icons/image';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import Play from '@lucide/svelte/icons/play';
	import Search from '@lucide/svelte/icons/search';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Star from '@lucide/svelte/icons/star';
	import X from '@lucide/svelte/icons/x';
	import { api, parseGeo, rangeDates, formatDate, TAG_TYPES, type Geo, type Photo, type Tag } from '#lib/client.ts';
	import { COLORS } from '#lib/colors.ts';
	import { STARRED, type Collection } from '#lib/collections.ts';
	import { localDay } from '#lib/today.ts';
	import { tripDates, type Trip } from '#lib/trips.ts';
	import CollectionMenu from '#lib/components/CollectionMenu.svelte';
	import Dropdown from '#lib/components/Dropdown.svelte';
	import LocationDialog from '#lib/components/LocationDialog.svelte';
	import SetLocationDialog from '#lib/components/SetLocationDialog.svelte';
	import PhotoShelf from '#lib/components/PhotoShelf.svelte';
	import SlideshowView from '#lib/components/SlideshowView.svelte';
	import TagChip from '#lib/components/TagChip.svelte';
	import { indexing, refreshStatus } from '#lib/status.svelte.ts';
	import { buildLayout, byDate, groupMonths, locate, rowAt, rowsBetween, rowTop, sortFor, GAP, GROUPINGS, HEAD, SORTS, type Grouping, type TimelineMonth } from '#lib/timeline.ts';

	// Filter state lives in the URL: ?tags=1,2&not=3&range=12m&from=&to=&q=&geo=lat,lon,km&collection=3&trip=4&day=MM-DD&similar=5&sort=oldest
	// ?view= picks what shows the results: the photo grid when it is absent, `slideshow`, or `faces`
	// for the face grid, which only applies while the filter has exactly one person. With the
	// slideshow, ?photo=<id> is the photo to start on; it is taken off the URL once that is found.
	let params = $derived(page.url.searchParams);
	let selectedIds = $derived(
		(params.get('tags') ?? '').split(',').map(Number).filter((n) => n > 0)
	);
	// Tags the photos must not have.
	let excludedIds = $derived(
		(params.get('not') ?? '').split(',').map(Number).filter((n) => n > 0)
	);
	let range = $derived(params.get('range') ?? 'all');
	let from = $derived(params.get('from') ?? '');
	let to = $derived(params.get('to') ?? '');
	let q = $derived(params.get('q') ?? '');
	let geo = $derived(parseGeo(params.get('geo')));
	let collectionId = $derived(Number(params.get('collection')) || null);
	let tripId = $derived(Number(params.get('trip')) || null);
	// The photo the results have to look like.
	let similarId = $derived(Number(params.get('similar')) || null);
	// The order of the results: closest match first with that filter, newest first without, unless ?sort= says otherwise.
	let sort = $derived(sortFor(params.get('sort'), similarId != null));
	// Only an order by date has months for the headings and the date list.
	let dated = $derived(byDate(sort));
	// This day of the year, in every year.
	let onDay = $derived(/^\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day') : null);
	let onDayLabel = $derived.by(() => {
		if (!onDay) return '';
		const d = new Date(2000, Number(onDay.slice(0, 2)) - 1, Number(onDay.slice(3)));
		return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}, every year`;
	});
	let wantFaces = $derived(params.get('view') === 'faces');
	let slideshow = $derived(params.get('view') === 'slideshow');
	let locationOpen = $state(false);
	// Which of the Filter menu's submenus is open beside it.
	let filterSub = $state<'date' | 'color' | null>(null);

	let allTags = $state<Tag[]>([]);
	let collections = $state<Collection[]>([]);
	let trips = $state<Trip[]>([]);
	let years = $state<{ year: string; count: number }[]>([]);
	// The outline of the result set: every photo's shape, by month. Photo rows are fetched in
	// chunks of CHUNK by their position in the result set, only for the part of the grid on screen.
	const CHUNK = 200;
	let months = $state.raw<TimelineMonth[]>([]);
	let facesLayout = $state(false);
	let chunks = $state.raw<Record<number, Photo[]>>({});
	let fetching = new Map<number, Promise<void>>();
	let facets = $state<Tag[]>([]);
	// With the similar filter: whether its photo can be compared, and what may be keeping matches back.
	let similar = $state<{ comparable: boolean; unscanned: number; helperOutdated: boolean } | null>(null);
	let total = $state(0);
	let loading = $state(false);
	let failed = $state<string | null>(null);
	let doneAtLoad = $state(0);
	let openIndex = $state<number | null>(null);
	let requestId = 0;

	let tagById = $derived(new Map(allTags.map((t) => [t.id, t])));
	let selected = $derived(selectedIds.map((id) => tagById.get(id)).filter((t) => t != null));
	let excluded = $derived(excludedIds.map((id) => tagById.get(id)).filter((t) => t != null));
	let collection = $derived(collections.find((c) => c.id === collectionId));
	let trip = $derived(trips.find((t) => t.id === tripId));
	let people = $derived(selected.filter((t) => t.type === 'person'));
	// A face for each person, to go in their chip in the search box; fetched once one is needed.
	let faceOf = $state.raw<Record<number, number>>({});
	let facesAsked = false;
	$effect(() => {
		if (facesAsked || !selected.some((t) => t.type === 'person') && !excluded.some((t) => t.type === 'person')) return;
		facesAsked = true;
		api<{ people: { id: number; samples: number[] }[] }>('/api/people')
			.then((res) => (faceOf = Object.fromEntries(res.people.filter((p) => p.samples.length).map((p) => [p.id, p.samples[0]]))))
			.catch(() => {});
	});
	let facePerson = $derived(people.length === 1 ? people[0] : null);
	let faceMode = $derived(wantFaces && facePerson != null);
	// The server decides the same thing from the tags, so go by what it sent.
	let showFaces = $derived(faceMode && facesLayout);
	let view = $derived(slideshow ? 'slideshow' : faceMode ? 'faces' : 'grid');
	let stale = $derived((indexing.status?.counts.done ?? 0) !== doneAtLoad && !loading);

	function setParams(changes: Record<string, string | null>, replace = false) {
		const p = new URLSearchParams(page.url.search);
		for (const [k, v] of Object.entries(changes)) {
			if (v) p.set(k, v);
			else p.delete(k);
		}
		const qs = p.toString();
		void goto(qs ? `?${qs}` : page.url.pathname, { reset: false, replace });
	}

	function query(withGeo = true): string {
		const p = new URLSearchParams();
		if (withGeo && geo) p.set('geo', `${geo.lat},${geo.lon},${geo.km}`);
		if (selectedIds.length) p.set('tags', selectedIds.join(','));
		if (excludedIds.length) p.set('not', excludedIds.join(','));
		if (collectionId) p.set('collection', String(collectionId));
		if (tripId) p.set('trip', String(tripId));
		if (onDay) p.set('day', onDay);
		if (similarId) p.set('similar', String(similarId));
		if (sort !== sortFor(null, similarId != null)) p.set('sort', sort);
		const dates = rangeDates(range, from, to);
		if (dates.from) p.set('from', dates.from);
		if (dates.to) p.set('to', dates.to);
		if (q) p.set('q', q);
		if (withGeo && wantFaces) p.set('faces', '1');
		return p.toString();
	}

	async function loadTags() {
		const res = await api<{ tags: Tag[]; years: typeof years }>('/api/tags');
		allTags = res.tags;
		years = res.years;
	}

	async function loadCollections() {
		collections = (await api<{ collections: Collection[] }>('/api/collections')).collections;
	}

	async function loadTrips() {
		trips = (await api<{ trips: Trip[] }>('/api/trips?covers=0')).trips;
	}

	const photoAt = (index: number): Photo | undefined => chunks[Math.floor(index / CHUNK)]?.[index % CHUNK];
	const fetchChunk = async (n: number) =>
		(await api<{ photos: Photo[] }>(`/api/photos?${query()}&offset=${n * CHUNK}&limit=${CHUNK}`)).photos;

	function ensureChunk(n: number): Promise<void> {
		if (loading || n < 0 || n * CHUNK >= total || chunks[n]) return Promise.resolve();
		const known = fetching.get(n);
		if (known) return known;
		const id = requestId;
		const batch = fetching;
		const done = fetchChunk(n)
			.then((photos) => {
				if (id === requestId) chunks = { ...chunks, [n]: photos };
			})
			.catch((e) => {
				if (id === requestId) failed = (e as Error).message;
			})
			.finally(() => batch.delete(n));
		fetching.set(n, done);
		return done;
	}

	/** Fetch the photos from index `a` to `b` that aren't loaded yet. */
	async function ensureRange(a: number, b: number) {
		const wanted: Promise<void>[] = [];
		for (let n = Math.floor(Math.max(a, 0) / CHUNK); n <= Math.floor(b / CHUNK); n++) wanted.push(ensureChunk(n));
		await Promise.all(wanted);
	}

	async function load() {
		const id = ++requestId;
		loading = true;
		failed = null;
		// Fetch the photos that will be on screen along with the outline, so both swap in at once:
		// the same part of the grid on a refresh, the top after a filter change.
		// The slideshow has a photo on show whether or not the shelf is open.
		let keep = slideshow ? slideIndex : openIndex;
		// After a change of filter the slideshow starts again from the first photo.
		let openId = keep == null || (slideshow && restart) ? null : photoAt(keep)?.id;
		const startId = slideshow ? Number(params.get('photo')) || null : null;
		try {
			const startAt = startId ? (await fetchIds()).indexOf(startId) : -1;
			if (startAt >= 0) [keep, openId] = [startAt, startId];
		} catch {
			// The load below reports what is wrong.
		}
		if (id !== requestId) return;
		const wanted = new Set(slideshow ? [] : anchor && visibleChunks ? span(visibleChunks[0], visibleChunks[1]) : [0]);
		if (keep != null) wanted.add(Math.floor(keep / CHUNK));
		try {
			const [res, ...lists] = await Promise.all([
				api<{ months: TimelineMonth[]; faces: boolean; total: number; facets: Tag[]; similar?: typeof similar }>(`/api/photos/timeline?${query()}`),
				...[...wanted].map(fetchChunk)
			]);
			if (id !== requestId) return;
			const fresh: Record<number, Photo[]> = {};
			[...wanted].forEach((n, i) => lists[i].length && (fresh[n] = lists[i]));
			if (keep != null) {
				// Keep the shelf on its photo if it is still nearby; otherwise on the same position.
				let at = -1;
				for (const [n, list] of Object.entries(fresh)) {
					const j = list.findIndex((p) => p.id === openId);
					if (j >= 0) at = Number(n) * CHUNK + j;
				}
				const next = at >= 0 ? at : res.total ? Math.min(keep, res.total - 1) : null;
				if (slideshow) slideIndex = next ?? 0;
				if (openIndex != null) openIndex = next;
			}
			months = res.months;
			facesLayout = res.faces;
			chunks = fresh;
			fetching = new Map();
			total = res.total;
			facets = res.facets;
			similar = res.similar ?? null;
			doneAtLoad = indexing.status?.counts.done ?? doneAtLoad;
			if (!anchor) window.scrollTo(0, 0);
			restart = false;
			if (startId) setParams({ photo: null }, true);
		} catch (e) {
			if (id === requestId) failed = (e as Error).message;
		} finally {
			if (id === requestId) loading = false;
		}
	}
	const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

	function refresh() {
		// The grid's own requests first: the server answers one at a time, in the order they come.
		void load();
		void loadTags();
		void loadCollections();
		void loadTrips();
	}

	/** A photo was removed from the index in the shelf: reload, which leaves the shelf on the next one. */
	async function removed() {
		await refreshStatus();
		refresh();
	}

	/** The shelf's photo went into or out of a collection; if it's the one on show, the results changed. */
	function collectionChanged(id: number) {
		void loadCollections();
		if (id === collectionId) void load();
	}

	/** Change a loaded photo's row in place. */
	function patchPhoto(id: number, change: Partial<Photo>) {
		for (const [n, list] of Object.entries(chunks)) {
			const i = list.findIndex((p) => p.id === id);
			if (i >= 0) chunks = { ...chunks, [n]: list.with(i, { ...list[i], ...change }) };
		}
	}

	/** Put a photo in Starred or take it out, from its tile or the shelf. */
	async function toggleStar(photo: Photo) {
		const on = !photo.starred;
		patchPhoto(photo.id, { starred: Number(on) });
		try {
			await api('/api/photos/collections', { ids: [photo.id], ...(on ? { add: STARRED } : { remove: STARRED }) });
		} catch (e) {
			patchPhoto(photo.id, { starred: Number(!on) });
			failed = (e as Error).message;
			return;
		}
		collectionChanged(STARRED);
	}

	// Reload whenever the URL's filter changes. Going to or from the slideshow leaves the results
	// as they are, so that doesn't.
	let filterKey = $derived(query());
	$effect(() => {
		void filterKey;
		picked = [];
		clearChosen();
		anchor = null;
		personName = '';
		untrack(() => {
			restart = true;
			slideIndex = 0;
			if (slideshow && openIndex != null) openIndex = 0;
			refresh();
		});
	});

	// --- slideshow: the results one photo at a time, in place of the grid ---
	let slideIndex = $state(0);
	let restart = false; // the filter has changed since the last load
	// The photo the slideshow was left on, for the grid to scroll to once it is back.
	let returnTo = $state<number | null>(null);
	let wasSlideshow = false;
	// Start from the shelf's photo, or the top of what the grid was showing; go back to the grid there.
	$effect(() => {
		const on = slideshow;
		untrack(() => {
			if (on && !wasSlideshow) slideIndex = Math.min(openIndex ?? anchor?.index ?? 0, Math.max(total - 1, 0));
			if (!on && wasSlideshow) returnTo = slideIndex;
			wasSlideshow = on;
		});
	});
	$effect(() => {
		if (!gridEl || !gridWidth || returnTo == null) return;
		const index = returnTo;
		returnTo = null;
		untrack(() => {
			const at = locate(layout, index);
			if (at) scrollGridTo(rowTop(layout, at.month, at.row), 8);
			measure();
		});
	});

	/** The slideshow and the shelf, when it is open beside it, are on the same photo. */
	function showSlide(index: number) {
		slideIndex = index;
		if (openIndex != null) openIndex = index;
	}

	// --- face mode: pick faces and move them to another person ---
	let picked = $state<number[]>([]);
	let lastPicked: { face: number; index: number } | null = null;
	let moveName = $state('');
	let moving = $state(false);

	/** Toggle one face, or with `extend` pick every face from the last one toggled to this one. */
	async function togglePick(face: number, index: number, extend: boolean) {
		const last = lastPicked;
		const here = { face, index };
		lastPicked = here;
		if (extend && last) {
			const [a, b] = last.index <= index ? [last, here] : [here, last];
			await ensureRange(a.index, b.index);
			const order = span(a.index, b.index).flatMap((i) => photoAt(i)?.faces ?? []);
			const [from, to] = [order.indexOf(a.face), order.indexOf(b.face)].sort((x, y) => x - y);
			if (from >= 0) {
				picked = [...new Set([...picked, ...order.slice(from, to + 1)])];
				return;
			}
		}
		picked = picked.includes(face) ? picked.filter((f) => f !== face) : [...picked, face];
	}

	/** A click opens the photo, unless a selection is under way. */
	function onFaceClick(e: MouseEvent, face: number, index: number) {
		if (picked.length || e.shiftKey || e.metaKey) void togglePick(face, index, e.shiftKey);
		else openIndex = index;
	}

	/** Move the picked faces to the named person; an empty name leaves them with nobody. */
	async function movePicked(name: string) {
		const person = facePerson?.id;
		moving = true;
		failed = null;
		try {
			const { id } = await api<{ id: number | null }>('/api/faces', { ids: picked, name });
			picked = [];
			moveName = '';
			await loadTags();
			if (person != null && !tagById.has(person)) {
				// Every face moved, so the person is gone: follow the faces, or drop the tag.
				const tags = selectedIds.flatMap((t) => (t !== person ? [t] : id != null ? [id] : []));
				setParams({ tags: [...new Set(tags)].join(',') || null }, true);
			} else {
				await load();
			}
		} catch (e) {
			failed = (e as Error).message;
		} finally {
			moving = false;
		}
	}

	// --- naming: a person in the filter that the face grouping made and nobody has named yet ---
	let unnamed = $derived(people.find((t) => t.auto) ?? null);
	let personName = $state('');
	let naming = $state(false);

	/** Give the unnamed person a name. One that is already somebody's merges the two, and the filter follows. */
	async function namePerson() {
		const person = unnamed;
		const name = personName.trim();
		if (!person || !name) return;
		naming = true;
		failed = null;
		try {
			const { id } = await api<{ id: number }>(`/api/people/${person.id}`, { name });
			personName = '';
			if (id !== person.id) setParams({ tags: [...new Set(selectedIds.map((t) => (t === person.id ? id : t)))].join(',') }, true);
			else await loadTags();
		} catch (e) {
			failed = (e as Error).message;
		} finally {
			naming = false;
		}
	}
	// The form coming or going moves the grid down or up without resizing it.
	$effect(() => {
		void unnamed;
		untrack(measure);
	});

	// --- selecting photos, to tag or remove several at once ---
	// By photo id, so the selection can cover photos that aren't loaded.
	let chosen = $state.raw<ReadonlySet<number>>(new Set());
	let lastChosen: number | null = null; // position of the photo last toggled, for shift-click
	let busy = $state(false);
	let tagName = $state('');
	// Which removal in the Delete menu is waiting for its confirming click.
	let confirming = $state<'index' | 'file' | null>(null);
	let chosenCount = $derived(`${chosen.size.toLocaleString()} ${chosen.size === 1 ? 'photo' : 'photos'}`);
	// The tags a photo can be given by hand: people come from faces, colors from the pixels.
	let editableTags = $derived(allTags.filter((t) => t.type !== 'person' && t.type !== 'color'));

	function clearChosen() {
		chosen = new Set();
		lastChosen = null;
		confirming = null;
	}

	const fetchIds = async (range = '') => (await api<{ ids: number[] }>(`/api/photos/ids?${query()}${range}`)).ids;

	/** Toggle one photo, or with `extend` select every photo from the last one toggled to this one. */
	async function toggleChosen(id: number, index: number, extend: boolean) {
		const last = lastChosen;
		lastChosen = index;
		if (extend && last != null && last !== index) {
			const from = Math.min(last, index);
			try {
				const ids = await fetchIds(`&offset=${from}&limit=${Math.abs(last - index) + 1}`);
				chosen = new Set([...chosen, ...ids]);
			} catch (e) {
				failed = (e as Error).message;
			}
			return;
		}
		const next = new Set(chosen);
		if (!next.delete(id)) next.add(id);
		chosen = next;
	}

	async function chooseAll() {
		try {
			chosen = new Set(await fetchIds());
		} catch (e) {
			failed = (e as Error).message;
		}
	}

	/** A click opens the photo, unless a selection is under way. */
	function onPhotoClick(e: MouseEvent, photo: Photo | undefined, index: number) {
		if (photo && (chosen.size || e.shiftKey || e.metaKey)) void toggleChosen(photo.id, index, e.shiftKey);
		else openIndex = index;
	}

	/** Run a change to the selected photos, then reload; `after` gets the change's result once the page has. */
	async function bulk<T>(change: (ids: number[]) => Promise<T>, after?: (result: T) => void) {
		busy = true;
		failed = null;
		let error: string | null = null;
		let result: T | undefined;
		try {
			result = await change([...chosen]);
		} catch (e) {
			error = (e as Error).message;
		}
		lastChosen = null;
		await Promise.all([refreshStatus(), loadTags(), loadCollections(), load()]);
		if (error) failed = error;
		else after?.(result as T);
		busy = false;
	}

	function addTagToChosen() {
		const name = tagName.trim();
		if (!name) return;
		void bulk(
			(ids) => api('/api/photos/tags', { ids, add: name }),
			() => (tagName = '')
		);
	}

	function removeTagFromChosen(tag: Tag) {
		void bulk(
			(ids) => api('/api/photos/tags', { ids, remove: tag.id }),
			// Photos that were only here because of that tag have left the results.
			() => selectedIds.includes(tag.id) && clearChosen()
		);
	}

	/** Take the selected photos out of the index, and with `file` also move their files to the Trash. */
	function removeChosen(file: boolean) {
		void bulk(
			(ids) => api<{ removed: number; failed: { id: number; message: string }[] }>('/api/photos/remove', { ids, file }),
			(res) => {
				// Keep the ones that are still here selected, so they can be tried again.
				chosen = new Set(res.failed.map((f) => f.id));
				confirming = null;
				if (res.failed.length) {
					const n = res.failed.length;
					failed = `${n.toLocaleString()} ${n === 1 ? 'file' : 'files'} could not be moved to the Trash: ${res.failed[0].message}`;
				}
			}
		);
	}

	const chosenCollections = () => api<{ collections: Collection[] }>('/api/photos/collections', { ids: [...chosen] });

	function addChosenTo(target: { add: number } | { create: string }) {
		void bulk((ids) => api('/api/photos/collections', { ids, ...target }));
	}

	function removeChosenFrom(c: Collection) {
		void bulk(
			(ids) => api('/api/photos/collections', { ids, remove: c.id }),
			// Out of the collection on show, they have left the results.
			() => c.id === collectionId && clearChosen()
		);
	}

	/** Whether the dialog that says where the selected photos were taken is open. */
	let placing = $state(false);
	function placeChosen(change: { lat: number; lon: number } | { clear: true }) {
		placing = false;
		void bulk((ids) => api('/api/photos/location', { ids, ...change }));
	}

	const chosenTags = () => api<{ tags: Tag[] }>('/api/photos/tags', { ids: [...chosen] });

	// A confirm button replaces the item that had focus, so hand the focus over.
	function focus(node: HTMLElement) {
		node.focus();
	}

	/** Escape drops the selection, once nothing else on the page has a use for the key. */
	function onWindowKey(e: KeyboardEvent) {
		if (e.key !== 'Escape' || openIndex != null || locationOpen || placing || e.target instanceof HTMLInputElement) return;
		picked = [];
		clearChosen();
		// A key the page leaves alone goes back to the app's window, which plays the alert sound.
		e.preventDefault();
	}

	// Adopt the status count once it first arrives, so "new photos" only shows for later changes.
	$effect(() => {
		if (doneAtLoad === 0 && indexing.status) doneAtLoad = indexing.status.counts.done;
	});

	// --- search box: free text and tags in one input ---
	// Words are searched as text (debounced, kept in ?q=). Picking a suggestion turns the words it
	// matched into a tag chip. A trailing "person:eli" is only ever a tag lookup, never text.
	// Trips are suggested alongside the tags, as "trip:Lisbon 2012"; picking one sets ?trip=. So are
	// "date:On this day" and "collection:Starred". A "-" in front ("-dog", "-person:eli") asks for
	// photos without the tag, and is never searched as text.
	const ON_THIS_DAY = -1e9;
	const STARRED_TAG = ON_THIS_DAY - 1;
	const SUGGESTED = [...TAG_TYPES, 'trip', 'date', 'collection'];
	let input = $state('');
	let pickerOpen = $state(false);
	let highlight = $state(-1);
	let inputEl = $state<HTMLInputElement>();
	let qTimer: ReturnType<typeof setTimeout>;
	let syncedQ: string | null = null; // the ?q= value the input already reflects

	// Adopt ?q= when it changes from outside the input (links, Clear, history).
	$effect(() => {
		if (q !== syncedQ) {
			clearTimeout(qTimer);
			input = q;
		}
		syncedQ = q;
	});

	let parsed = $derived.by(() => {
		const words = input.trim().split(/\s+/).filter(Boolean);
		const typedAt = words.findLastIndex((w) => {
			const prefix = w.match(/^-?([a-z]+):/i)?.[1].toLowerCase();
			return prefix != null && SUGGESTED.some((t) => t.startsWith(prefix));
		});
		const plain = (list: string[]) => list.filter((w) => !w.startsWith('-')).join(' ');
		if (typedAt < 0) return { words, text: plain(words), typed: null };
		const [type, ...rest] = words.slice(typedAt).join(' ').toLowerCase().split(':');
		return {
			words,
			text: plain(words.slice(0, typedAt)),
			typed: { type: type.replace(/^-/, ''), needle: rest.join(':').trim(), not: type.startsWith('-') }
		};
	});

	/** Tag matches, each with the text that stays in the input if it is picked. */
	let suggestions = $derived.by(() => {
		const { words, text, typed } = parsed;
		const out: { tag: Tag; rest: string; len: number; needle: string; not: boolean }[] = [];
		// What isn't a tag stands in the list as one with a negative id (a trip's is its own, negated);
		// `pick` tells them apart. Only tags can be asked for with "-".
		const available = [
			...allTags.filter((t) => !selectedIds.includes(t.id) && !excludedIds.includes(t.id)),
			...trips.filter((t) => t.id !== tripId).map((t): Tag => ({ id: -t.id, type: 'trip', name: t.name, auto: 0, count: t.count }))
		];
		if (!onDay) available.push({ id: ON_THIS_DAY, type: 'date', name: 'On this day', auto: 0, count: -1 });
		if (collectionId !== STARRED)
			available.push({ id: STARRED_TAG, type: 'collection', name: 'Starred', auto: 0, count: collections.find((c) => c.id === STARRED)?.count ?? -1 });
		if (typed) {
			for (const tag of available) {
				if (typed.not && tag.id < 0) continue;
				if (tag.type.startsWith(typed.type) && tag.name.toLowerCase().includes(typed.needle))
					out.push({ tag, rest: text, len: 0, needle: typed.needle, not: typed.not });
			}
		} else {
			// Match the longest run of trailing words, so "hello golden ret" finds "golden retriever".
			const lower = words.map((w) => w.toLowerCase());
			for (const tag of available) {
				const name = tag.name.toLowerCase();
				for (let len = Math.min(lower.length, 4); len > 0; len--) {
					const not = lower[lower.length - len].startsWith('-');
					const needle = lower.slice(-len).join(' ').replace(/^-/, '');
					if (!needle || (not && tag.id < 0) || !name.includes(needle)) continue;
					out.push({ tag, rest: words.slice(0, -len).join(' '), len, needle, not });
					break;
				}
			}
		}
		const starts = (s: (typeof out)[number]) => Number(s.tag.name.toLowerCase().startsWith(s.needle));
		return out.sort((a, b) => b.len - a.len || starts(b) - starts(a) || b.tag.count - a.tag.count).slice(0, 12);
	});

	function commitText() {
		clearTimeout(qTimer);
		if (parsed.text === q) return;
		syncedQ = parsed.text;
		setParams({ q: parsed.text || null }, true);
	}

	function onInput() {
		pickerOpen = true;
		// Enter searches text unless the user is explicitly typing a tag ("person:eli").
		highlight = parsed.typed || suggestions[0]?.not ? 0 : -1;
		clearTimeout(qTimer);
		qTimer = setTimeout(commitText, 300);
	}

	function pick(s: (typeof suggestions)[number]) {
		clearTimeout(qTimer);
		input = s.rest;
		syncedQ = s.rest;
		const q = s.rest || null;
		if (s.tag.type === 'trip') setParams({ trip: String(-s.tag.id), q });
		else if (s.tag.id === ON_THIS_DAY) setParams({ day: localDay(new Date()).slice(5), q });
		else if (s.tag.id === STARRED_TAG) setParams({ collection: String(STARRED), q });
		else if (s.not) setParams({ not: [...excludedIds, s.tag.id].join(','), q });
		else setParams({ tags: [...selectedIds, s.tag.id].join(','), q });
		highlight = -1;
		pickerOpen = false;
	}

	function addTag(id: number) {
		setParams({ tags: [...selectedIds, id].join(',') });
	}
	function removeTag(id: number) {
		setParams({
			tags: selectedIds.filter((t) => t !== id).join(',') || null,
			not: excludedIds.filter((t) => t !== id).join(',') || null
		});
	}
	/** Turn a tag in the filter round: photos without it, or photos with it. */
	function negateTag(id: number, not: boolean) {
		const tags = selectedIds.filter((t) => t !== id);
		const nots = excludedIds.filter((t) => t !== id);
		(not ? nots : tags).push(id);
		setParams({ tags: tags.join(',') || null, not: nots.join(',') || null });
	}
	function toggleTag(id: number) {
		if (selectedIds.includes(id)) removeTag(id);
		else addTag(id);
	}
	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			pickerOpen = true;
			highlight = Math.min(highlight + 1, suggestions.length - 1);
			e.preventDefault();
		} else if (e.key === 'ArrowUp') {
			highlight = Math.max(highlight - 1, -1);
			e.preventDefault();
		} else if (e.key === 'Enter') {
			if (pickerOpen && suggestions[highlight]) pick(suggestions[highlight]);
			else {
				commitText();
				pickerOpen = false;
			}
		} else if (e.key === 'Escape') {
			pickerOpen = false;
			highlight = -1;
			e.preventDefault();
		} else if (e.key === 'Backspace' && !input) {
			// Remove the last chip, in the order they are shown.
			if (range !== 'all') setRange('all');
			else if (similarId) setParams({ similar: null });
			else if (geo) applyGeo(null);
			else if (excludedIds.length) removeTag(excludedIds[excludedIds.length - 1]);
			else if (selectedIds.length) removeTag(selectedIds[selectedIds.length - 1]);
			else if (onDay) setParams({ day: null });
			else if (tripId) setParams({ trip: null });
			else if (collectionId) setParams({ collection: null });
		}
	}

	function clearAll() {
		clearTimeout(qTimer);
		input = '';
		highlight = -1;
		if (hasFilter) void goto('/');
		inputEl?.focus();
	}

	function applyGeo(next: Geo | null) {
		locationOpen = false;
		setParams({ geo: next ? `${next.lat},${next.lon},${next.km}` : null });
	}

	const PRESETS = [
		{ value: 'all', label: 'All time' },
		{ value: '30d', label: 'Last 30 days' },
		{ value: '12m', label: 'Last 12 months' }
	];
	const shortDate = (ymd: string) =>
		new Date(`${ymd}T00:00:00`).toLocaleDateString(undefined, { dateStyle: 'medium' });
	let rangeLabel = $derived.by(() => {
		if (range === 'custom') {
			if (from && to) return `${shortDate(from)} – ${shortDate(to)}`;
			if (from) return `Since ${shortDate(from)}`;
			if (to) return `Until ${shortDate(to)}`;
			return 'Custom range';
		}
		return PRESETS.find((p) => p.value === range)?.label ?? range.match(/^y(\d{4})$/)?.[1] ?? 'All time';
	});

	function setRange(value: string) {
		setParams({ range: value === 'all' ? null : value, from: null, to: null });
	}
	function setCustom(key: 'from' | 'to', value: string) {
		const dates = { from, to, [key]: value };
		setParams({ range: dates.from || dates.to ? 'custom' : null, from: dates.from || null, to: dates.to || null });
	}

	let hasFilter = $derived(selectedIds.length > 0 || excludedIds.length > 0 || range !== 'all' || q !== '' || geo != null || collectionId != null || tripId != null || onDay != null || similarId != null);
	// Colors have their own menu, so they stay out of the facet strip.
	let visibleFacets = $derived(
		facets.filter((t) => t.type !== 'color' && !selectedIds.includes(t.id)).slice(0, 24)
	);
	let colorTags = $derived(
		Object.keys(COLORS)
			.map((name) => allTags.find((t) => t.type === 'color' && t.name === name))
			.filter((t) => t != null)
	);
	let selectedColors = $derived(colorTags.filter((t) => selectedIds.includes(t.id)));
	const monthFormat = {
		long: new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }),
		short: new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' })
	};
	function monthLabel(key: string, style: 'long' | 'short' = 'long'): string {
		const d = new Date(`${key}-01T00:00:00`);
		return isNaN(d.getTime()) ? key : monthFormat[style].format(d);
	}
	// The two bars that stay at the top: the search row, and the count and view controls. What is
	// between them scrolls away under the first.
	let filtersHeight = $state(0);
	let viewbarHeight = $state(0);
	let barsHeight = $derived(filtersHeight + viewbarHeight);

	// Thumbnail row height, remembered per browser.
	const TILE = { min: 60, max: 280, initial: 170, key: 'everyphoto.tileSize' };
	function storedTileSize(): number {
		try {
			const n = Number(localStorage.getItem(TILE.key));
			if (n >= TILE.min && n <= TILE.max) return n;
		} catch {
			// storage unavailable
		}
		return TILE.initial;
	}
	let tileSize = $state(storedTileSize());
	$effect(() => {
		try {
			localStorage.setItem(TILE.key, String(tileSize));
		} catch {
			// storage unavailable
		}
	});

	// What the grid's headings divide it by, remembered per browser.
	const GROUP_KEY = 'everyphoto.groupBy';
	const GROUP_LABELS: Record<Grouping, string> = { month: 'Month', year: 'Year', none: 'None' };
	const SORT_LABELS: Record<(typeof SORTS)[number], string> = { newest: 'Newest', oldest: 'Oldest', closest: 'Closest match', size: 'Largest file' };
	function storedGroupBy(): Grouping {
		try {
			const stored = localStorage.getItem(GROUP_KEY);
			const found = GROUPINGS.find((g) => g === stored);
			if (found) return found;
		} catch {
			// storage unavailable
		}
		return 'month';
	}
	let groupBy = $state(storedGroupBy());
	$effect(() => {
		try {
			localStorage.setItem(GROUP_KEY, groupBy);
		} catch {
			// storage unavailable
		}
	});

	// --- the grid: laid out in full from the outline, drawn only near the viewport ---
	let gridEl = $state<HTMLElement>();
	let gridWidth = $state(0);
	// Without dates to go by there is one group and no heading.
	let grouping = $derived(dated ? groupBy : 'none');
	let layout = $derived(buildLayout(groupMonths(months, grouping), gridWidth, tileSize, showFaces, grouping === 'none' ? 0 : HEAD));
	let labels = $derived(layout.months.map((m) => (grouping === 'month' ? monthLabel(m.key) : m.key)));
	// Index of each month's first photo in the result set, to find months inside larger groups.
	let monthStarts = $derived.by(() => {
		let n = 0;
		return months.map((m) => (n += m.shapes.length) - m.shapes.length);
	});
	// Where things are, as of the last scroll or resize. `viewTop` is how far the top of the
	// window is below the top of the grid, in coarse steps so scrolling doesn't redraw every frame.
	let viewTop = $state(0);
	let viewHeight = $state(0);
	let gridTop = $state(0); // the grid's offset in the document
	let stuck = $state(0); // height of the app header and filter bar stuck to the top
	let scrollMax = $state(0);
	let scrollbar = $state(0); // width of a scrollbar that takes up space; 0 for overlay scrollbars
	let activeKey = $state('');
	let scrolling = $state(false);
	let scrollTimer: ReturnType<typeof setTimeout>;
	// The first row under the sticky bars, to put back there when the layout changes under it.
	let anchor: { index: number; offset: number } | null = null;

	function measure() {
		if (!gridEl) return;
		const rect = gridEl.getBoundingClientRect();
		stuck = (parseFloat(getComputedStyle(gridEl).getPropertyValue('--header-h')) || 0) + barsHeight;
		viewTop = Math.round(-rect.top / 100) * 100;
		viewHeight = window.innerHeight;
		gridTop = Math.round(rect.top + window.scrollY);
		scrollMax = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
		scrollbar = window.innerWidth - document.documentElement.clientWidth;
		const line = stuck + layout.head - rect.top;
		const at = line > 0 ? rowAt(layout, line) : null;
		anchor = at && { index: at.index, offset: rowTop(layout, at.month, at.row) - line };
		// The month of the first photo in that row: the last month starting at or before it.
		const month = at ? monthStarts.findLastIndex((start) => start <= at.index) : 0;
		activeKey = months[month]?.key ?? '';
	}

	function onScroll() {
		measure();
		scrolling = true;
		clearTimeout(scrollTimer);
		scrollTimer = setTimeout(() => (scrolling = false), 1200);
	}
	// The grid's size is the page's: measure again whenever it has actually changed on screen.
	$effect(() => {
		if (!gridEl) return;
		const observer = new ResizeObserver(measure);
		observer.observe(gridEl);
		return () => observer.disconnect();
	});

	/** Scroll so the grid offset `y` sits `below` pixels under the sticky bars and group heading. */
	function scrollGridTo(y: number, below = 0) {
		if (!gridEl) return;
		const top = gridEl.getBoundingClientRect().top + window.scrollY;
		window.scrollTo(0, top + y - stuck - layout.head - below);
	}

	/** Scroll just far enough to bring the photo at `index` into view. */
	function reveal(index: number) {
		const at = locate(layout, index);
		if (!at || !gridEl) return;
		const y = rowTop(layout, at.month, at.row);
		const onScreen = gridEl.getBoundingClientRect().top + y;
		if (onScreen < stuck + layout.head + 8) scrollGridTo(y, 8);
		else if (onScreen + tileSize > window.innerHeight - 12) window.scrollBy(0, onScreen + tileSize + 12 - window.innerHeight);
	}

	// A new width, tile size or result set moves every row. Put the row that was at the top back
	// there, and keep the shelf's photo in view (opening the shelf narrows the grid).
	let laidOut: typeof layout | undefined;
	$effect(() => {
		const current = layout;
		const open = openIndex;
		untrack(() => {
			if (current !== laidOut && anchor) {
				const at = locate(current, anchor.index);
				if (at) scrollGridTo(rowTop(current, at.month, at.row), anchor.offset);
			}
			laidOut = current;
			if (open != null) reveal(open);
			measure();
		});
	});

	// One window height is drawn above and below the visible part of the grid.
	let drawn = $derived(rowsBetween(layout, viewTop - viewHeight, viewTop + 2 * viewHeight));
	let visibleChunks = $derived.by((): [number, number] | null => {
		let first = Infinity;
		let last = -1;
		for (const rows of drawn.values()) {
			first = Math.min(first, rows[0].cells[0].index);
			last = Math.max(last, rows[rows.length - 1].cells.at(-1)!.index);
		}
		return last < 0 ? null : [Math.floor(first / CHUNK), Math.floor(last / CHUNK)];
	});
	// Fetch the photos for the drawn rows once scrolling pauses, so dragging the scrollbar across
	// the whole library doesn't fetch everything it passes.
	let chunkTimer: ReturnType<typeof setTimeout>;
	$effect(() => {
		const wanted = visibleChunks;
		void chunks;
		void loading;
		clearTimeout(chunkTimer);
		if (wanted && !slideshow) chunkTimer = setTimeout(() => void ensureRange(wanted[0] * CHUNK, wanted[1] * CHUNK), 80);
	});

	// The shelf steps through the whole result set; keep the photos around its position loaded,
	// and show the last one it had while the next arrives.
	let shelfPhoto = $state.raw<Photo>();
	$effect(() => {
		if (openIndex == null) {
			shelfPhoto = undefined;
			return;
		}
		const photo = photoAt(openIndex);
		if (photo) shelfPhoto = photo;
		void loading;
		void ensureRange(openIndex - 5, openIndex + 5);
	});
	let shelfOpen = $derived(openIndex != null && shelfPhoto != null);

	// --- date list beside the scrollbar: a jump target per month, or per year when there are
	// more months than MONTH_TICKS, in a dark strip down the whole window that slides in while
	// the page scrolls. Each label sits level with the middle of the scrollbar's thumb when the
	// page is scrolled to that date, with a rule halfway to the next. ---
	const MONTH_TICKS = 24;
	const TICK_GAP = 18;
	let ticks = $derived.by(() => {
		const top = 14;
		const bottom = viewHeight - 14;
		if (scrollMax < viewHeight || bottom - top < 120) return [];
		const byMonth = months.length <= MONTH_TICKS;
		const out: { key: string; label: string; y: number; target: number }[] = [];
		let year = '';
		for (const [i, m] of months.entries()) {
			if (!byMonth && m.key.slice(0, 4) === year) continue;
			// The row the month starts in, which is mid-group unless the grid is grouped by month.
			const at = locate(layout, monthStarts[i]);
			if (!at) continue;
			year = m.key.slice(0, 4);
			const target = Math.min(Math.max(gridTop + rowTop(layout, at.month, at.row) - layout.head - stuck, 0), scrollMax);
			const y = Math.max(((target + viewHeight / 2) / (scrollMax + viewHeight)) * viewHeight, top);
			out.push({ key: m.key, label: byMonth ? monthLabel(m.key, 'short') : year, y, target });
		}
		// With more labels than there is room for, evenly spaced ones are kept, the first and the
		// last among them, and the one before stands in for each that is left out.
		const fit = Math.floor((bottom - top) / TICK_GAP) + 1;
		if (out.length > fit) {
			const all = out.slice();
			out.length = 0;
			for (let i = 0; i < fit; i++) out.push(all[Math.round((i * (all.length - 1)) / (fit - 1))]);
		}
		// A label that would overlap the one before moves down, and then any pushed off the bottom
		// move back up, pushing up the ones before them: the oldest dates, a few photos each beside
		// the years of thousands, all belong in the last few pixels.
		for (let i = 1; i < out.length; i++) out[i].y = Math.max(out[i].y, out[i - 1].y + TICK_GAP);
		for (let i = out.length - 1; i >= 0; i--) {
			out[i].y = Math.min(out[i].y, i === out.length - 1 ? bottom : out[i + 1].y - TICK_GAP);
		}
		return out.length > 1 ? out : [];
	});
	// With the months newest first, the tick in effect is the last one at or after the month on
	// screen; oldest first, the last at or before it.
	let activeTick = $derived(ticks.findLast((t) => (sort === 'oldest' ? t.key <= activeKey : t.key >= activeKey))?.key ?? ticks[0]?.key);
</script>

<svelte:window onscroll={onScroll} onresize={measure} onkeydown={onWindowKey} />

<div class="page" class:shelved={shelfOpen}>
<section class="filters" bind:offsetHeight={filtersHeight}>
	<div class="bar">
	<Dropdown ariaLabel="Filter by date, color or location" active={range !== 'all' || selectedColors.length > 0 || geo != null} onclose={() => (filterSub = null)}>
		{#snippet label()}<span class="funnel"><Funnel size={16} strokeWidth={1.75} aria-hidden="true" /></span>Filter{/snippet}
		{#snippet children(close)}
			<div class="menu plain filter">
				<button type="button" class:on={filterSub === 'date'} aria-expanded={filterSub === 'date'} onclick={() => (filterSub = filterSub === 'date' ? null : 'date')}>
					<Calendar size={17} strokeWidth={1.75} aria-hidden="true" /><span class="what">Date</span>
					{#if range !== 'all'}<span class="muted value">{rangeLabel}</span>{/if}
					<ChevronRight size={15} strokeWidth={1.75} aria-hidden="true" />
				</button>
				{#if colorTags.length}
					<button type="button" class:on={filterSub === 'color'} aria-expanded={filterSub === 'color'} onclick={() => (filterSub = filterSub === 'color' ? null : 'color')}>
						<Droplet size={17} strokeWidth={1.75} aria-hidden="true" /><span class="what">Color</span>
						{#if selectedColors.length}
							<span class="dots">
								{#each selectedColors as tag (tag.id)}
									<span style:background={COLORS[tag.name]}></span>
								{/each}
							</span>
						{/if}
						<ChevronRight size={15} strokeWidth={1.75} aria-hidden="true" />
					</button>
				{/if}
				<button type="button" onclick={() => (close(), (locationOpen = true))}>
					<MapPin size={17} strokeWidth={1.75} aria-hidden="true" /><span class="what">Location…</span>
				</button>
			</div>
			{#if filterSub === 'date'}
				<div class="submenu menu">
					{#each PRESETS as p (p.value)}
						<button type="button" aria-current={range === p.value ? 'true' : undefined} onclick={() => (setRange(p.value), close())}>
							{p.label}
						</button>
					{/each}
					{#if years.length}
						<hr />
						<div class="years">
							{#each years as y (y.year)}
								<button type="button" aria-current={range === `y${y.year}` ? 'true' : undefined} onclick={() => (setRange(`y${y.year}`), close())}>
									{y.year}
									<span class="muted n">{y.count.toLocaleString()}</span>
								</button>
							{/each}
						</div>
					{/if}
					<hr />
					<div class="custom" class:on={range === 'custom'}>
						<label>From <input type="date" value={from} max={to || undefined} onchange={(e) => setCustom('from', e.currentTarget.value)} /></label>
						<label>To <input type="date" value={to} min={from || undefined} onchange={(e) => setCustom('to', e.currentTarget.value)} /></label>
					</div>
				</div>
			{:else if filterSub === 'color'}
				<div class="submenu colors">
					{#each colorTags as tag (tag.id)}
						<button
							type="button"
							style:background={COLORS[tag.name]}
							aria-label={tag.name}
							aria-pressed={selectedIds.includes(tag.id)}
							title="{tag.name} ({tag.count.toLocaleString()})"
							onclick={() => toggleTag(tag.id)}
						></button>
					{/each}
				</div>
			{/if}
		{/snippet}
	</Dropdown>

	<div class="tagbox" role="search">
		<span class="glass"><Search size={18} strokeWidth={1.75} aria-hidden="true" /></span>
		{#if collectionId}
			<TagChip soft tag={{ type: 'collection', name: collection?.name ?? '…' }} onremove={() => setParams({ collection: null })} />
		{/if}
		{#if tripId}
			<TagChip soft tag={{ type: 'trip', name: trip?.name ?? '…' }} title={trip ? tripDates(trip) : undefined} onremove={() => setParams({ trip: null })} />
		{/if}
		{#if onDay}
			<TagChip soft tag={{ type: 'date', name: onDayLabel }} onremove={() => setParams({ day: null })} />
		{/if}
		{#each selected as tag (tag.id)}
			<TagChip soft {tag} face={faceOf[tag.id]} count={false} title="With this {tag.type === 'person' ? 'person' : 'tag'}. Click for photos without." onclick={() => negateTag(tag.id, true)} onremove={() => removeTag(tag.id)} />
		{/each}
		{#each excluded as tag (tag.id)}
			<TagChip {tag} face={faceOf[tag.id]} negated count={false} title="Without this {tag.type === 'person' ? 'person' : 'tag'}. Click for photos with." onclick={() => negateTag(tag.id, false)} onremove={() => removeTag(tag.id)} />
		{/each}
		{#if geo}
			<TagChip
				soft
				tag={{ type: 'place', name: `within ${geo.km} km of ${geo.lat.toFixed(3)}, ${geo.lon.toFixed(3)}` }}
				onclick={() => (locationOpen = true)}
				onremove={() => applyGeo(null)}
			/>
		{/if}
		{#if similarId}
			<TagChip soft tag={{ type: 'similar', name: 'Looks like this' }} photo={similarId} title="Photos that look like this one" onremove={() => setParams({ similar: null })} />
		{/if}
		{#if range !== 'all'}
			<TagChip soft tag={{ type: 'date', name: rangeLabel }} onremove={() => setRange('all')} />
		{/if}
		<div class="picker">
			<input
				type="text"
				placeholder={selected.length || excluded.length || geo || collectionId || tripId || onDay || similarId || range !== 'all' ? 'Add text or a tag…' : 'Search text or tags, e.g. receipt person:Eliot -screenshot'}
				aria-label="Search by text and tag"
				autocomplete="off"
				bind:value={input}
				bind:this={inputEl}
				oninput={onInput}
				onfocus={() => (pickerOpen = true)}
				onblur={() => setTimeout(() => (pickerOpen = false), 150)}
				onkeydown={onKey}
			/>
			{#if pickerOpen && suggestions.length}
				<ul class="suggestions">
					{#each suggestions as s, i (s.tag.id)}
						<li>
							<button type="button" class:active={i === highlight} onmousedown={(e) => e.preventDefault()} onclick={() => pick(s)}>
								<span class="swatch {s.tag.type}" style:background={s.tag.type === 'color' ? COLORS[s.tag.name] : undefined}></span>
								{#if s.not}<span class="not">not</span>{/if}
								<span class="muted">{s.tag.type}:</span>{s.tag.name}
								{#if s.tag.count >= 0}<span class="muted n">{s.tag.count.toLocaleString()}</span>{/if}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
		{#if input || hasFilter}
			<button class="clear" type="button" aria-label="Clear all filters" title="Clear all filters" onmousedown={(e) => e.preventDefault()} onclick={clearAll}><X size={16} strokeWidth={1.75} aria-hidden="true" /></button>
		{/if}
	</div>

	{#if collection && collection.count > 0}
		<button class="btn" type="button" title="Photos outside this collection that look like the ones in it" onclick={() => goto(`/collections/${collection.id}/similar`)}>
			<span class="funnel"><Sparkles size={16} strokeWidth={1.75} aria-hidden="true" /></span>Find similar
		</button>
	{/if}
	</div>

	{#if showFaces && picked.length}
		<form class="selection" onsubmit={(e) => (e.preventDefault(), movePicked(moveName))}>
			<strong>{picked.length.toLocaleString()} selected</strong>
			<input type="text" list="person-names" placeholder="Who is this?" aria-label="Person to move the selected faces to" bind:value={moveName} />
			<button class="btn" type="submit" disabled={!moveName.trim() || moving}>Move to this person</button>
			<button class="btn" type="button" disabled={moving} title="Take these faces away from {facePerson?.name} without naming them" onclick={() => movePicked('')}>
				Not {facePerson?.name}
			</button>
			<button class="btn" type="button" onclick={() => (picked = [])}>Cancel</button>
			<datalist id="person-names">
				{#each allTags as t (t.id)}
					{#if t.type === 'person' && !t.auto && t.id !== facePerson?.id}<option value={t.name}></option>{/if}
				{/each}
			</datalist>
		</form>
	{:else if !showFaces && chosen.size}
		<form class="selection" onsubmit={(e) => (e.preventDefault(), addTagToChosen())}>
			<strong>{chosen.size.toLocaleString()} selected</strong>
			{#if chosen.size < total}
				<button class="link" type="button" onclick={chooseAll}>Select all {total.toLocaleString()}</button>
			{/if}
			<input type="text" list="tag-names" placeholder="Tag to add" aria-label="Tag to add to the selected photos" autocomplete="off" bind:value={tagName} />
			<button class="btn" type="submit" disabled={!tagName.trim() || busy}>Add tag</button>
			<Dropdown ariaLabel="Remove a tag from the selected photos">
				{#snippet label()}Remove tag{/snippet}
				{#snippet children(close)}
					<div class="menu plain">
						{#await chosenTags()}
							<p class="muted">Loading…</p>
						{:then { tags }}
							{#each tags as tag (tag.id)}
								<button type="button" disabled={busy} onclick={() => (close(), removeTagFromChosen(tag))}>
									<span class="swatch {tag.type}"></span>
									<span class="muted">{tag.type}:</span>{tag.name}
									<span class="muted n">{tag.count.toLocaleString()}</span>
								</button>
							{:else}
								<p class="muted">These photos have no tags to remove.</p>
							{/each}
						{:catch e}
							<p class="error">{e.message}</p>
						{/await}
					</div>
				{/snippet}
			</Dropdown>
			<Dropdown ariaLabel="Add the selected photos to a collection, or remove them from one">
				{#snippet label()}Collection{/snippet}
				{#snippet children(close)}
					{#await chosenCollections()}
						<p class="muted wait">Loading…</p>
					{:then res}
						<CollectionMenu
							{collections}
							removable={res.collections}
							disabled={busy}
							onadd={(c) => (close(), addChosenTo({ add: c.id }))}
							oncreate={(name) => (close(), addChosenTo({ create: name }))}
							onremove={(c) => (close(), removeChosenFrom(c))}
						/>
					{:catch e}
						<p class="error wait">{e.message}</p>
					{/await}
				{/snippet}
			</Dropdown>
			<button class="btn" type="button" disabled={busy} title="Say where these photos were taken, for the ones without a GPS position" onclick={() => (placing = true)}>
				Set location…
			</button>
			<Dropdown ariaLabel="Delete the selected photos" onclose={() => (confirming = null)}>
				{#snippet label()}Delete{/snippet}
				{#snippet children(close)}
					<div class="menu plain">
						{#if confirming === 'index'}
							<button class="danger" type="button" use:focus disabled={busy} onclick={() => (close(), removeChosen(false))}>Confirm: remove {chosenCount} from index</button>
						{:else}
							<button type="button" title="Hide these photos from Everyphoto. The files stay on disk." onclick={() => (confirming = 'index')}>Remove from index…</button>
						{/if}
						{#if confirming === 'file'}
							<button class="danger" type="button" use:focus disabled={busy} onclick={() => (close(), removeChosen(true))}>Confirm: move {chosenCount} to Trash</button>
						{:else}
							<button type="button" title="Remove these photos from Everyphoto and move their files to the Trash." onclick={() => (confirming = 'file')}>Remove from index and delete files…</button>
						{/if}
					</div>
				{/snippet}
			</Dropdown>
			<button class="btn" type="button" onclick={clearChosen}>Cancel</button>
			<datalist id="tag-names">
				{#each editableTags as t (t.id)}<option value={t.name}></option>{/each}
			</datalist>
		</form>
	{/if}
</section>

{#if !slideshow && visibleFacets.length && total > 0}
	<div class="facets">
		<span class="muted lead">Narrow by</span>
		{#each visibleFacets as tag (tag.id)}
			<TagChip {tag} onclick={() => addTag(tag.id)} />
		{/each}
	</div>
{/if}

{#if unnamed && !slideshow}
	<form class="naming" onsubmit={(e) => (e.preventDefault(), namePerson())}>
		<label for="person-name">Who is {unnamed.name}?</label>
		<input id="person-name" type="text" list="named-people" placeholder="Name" autocomplete="off" bind:value={personName} />
		<button class="btn" type="submit" disabled={!personName.trim() || naming}>Save name</button>
		<span class="muted">The name of someone you have already named adds these photos to theirs.</span>
		<datalist id="named-people">
			{#each allTags as t (t.id)}
				{#if t.type === 'person' && !t.auto}<option value={t.name}></option>{/if}
			{/each}
		</datalist>
	</form>
{/if}

<!-- The count and how the results are shown. Stays under the search row, over the grid or the slideshow. -->
<div class="viewbar" bind:offsetHeight={viewbarHeight} style:top="calc(var(--header-h, 0px) + {filtersHeight}px)">
	<div class="inner">
		<div class="count">
			<h1>{total.toLocaleString()} {total === 1 ? 'photo' : 'photos'}</h1>
			{#if failed && !slideshow}<span class="error">{failed}</span>{/if}
			{#if stale}
				<button class="link" type="button" onclick={refresh}>More photos indexed. Refresh</button>
			{/if}
			{#if similar?.comparable && similar.unscanned > 0}
				<span class="muted">{similar.unscanned.toLocaleString()} {similar.unscanned === 1 ? 'photo is' : 'photos are'} still being prepared for comparison.</span>
			{/if}
		</div>
		<div class="controls">
			<Dropdown ariaLabel="Sort by: {SORT_LABELS[sort]}">
				{#snippet label()}<span class="muted">Sort</span>{SORT_LABELS[sort]}{/snippet}
				{#snippet children(close)}
					<div class="menu">
						{#each SORTS as s (s)}
							{#if s !== 'closest' || similarId}
								<button type="button" aria-current={sort === s ? 'true' : undefined} onclick={() => (setParams({ sort: s === sortFor(null, similarId != null) ? null : s }), close())}>{SORT_LABELS[s]}</button>
							{/if}
						{/each}
					</div>
				{/snippet}
			</Dropdown>
			{#if !slideshow}
				{#if dated}
				<Dropdown ariaLabel="Group by: {GROUP_LABELS[groupBy]}">
					{#snippet label()}<span class="muted">Group</span>{GROUP_LABELS[groupBy]}{/snippet}
					{#snippet children(close)}
						<div class="menu">
							{#each GROUPINGS as g (g)}
								<button type="button" aria-current={groupBy === g ? 'true' : undefined} onclick={() => ((groupBy = g), close())}>{GROUP_LABELS[g]}</button>
							{/each}
						</div>
					{/snippet}
				</Dropdown>
				{/if}
				<label class="size">
					<Image size={13} strokeWidth={1.75} aria-hidden="true" />
					<input type="range" min={TILE.min} max={TILE.max} step="10" aria-label="Thumbnail size" bind:value={tileSize} />
					<Image size={19} strokeWidth={1.75} aria-hidden="true" />
				</label>
			{/if}
			<div class="segments icons" role="group" aria-label="View">
				<button type="button" aria-label="Photo grid" title="Photo grid" aria-pressed={view === 'grid'} onclick={() => setParams({ view: null })}>
					<LayoutGrid size={17} strokeWidth={1.75} aria-hidden="true" />
				</button>
				<button type="button" aria-label="Slideshow" title="Slideshow" aria-pressed={view === 'slideshow'} onclick={() => setParams({ view: 'slideshow' })}>
					<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M10.5 9.5l4 2.5-4 2.5z" /></svg>
				</button>
				<button
					type="button"
					aria-label="Face grid"
					title={facePerson ? `Face grid: the faces recognized as ${facePerson.name}, to check them and move any that are someone else` : 'Face grid: filter by exactly one person to use it'}
					aria-pressed={view === 'faces'}
					disabled={!facePerson}
					onclick={() => setParams({ view: 'faces' })}
				>
					<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.5M15 9.5v.5" /></svg>
				</button>
			</div>
		</div>
	</div>
</div>

{#if slideshow && total > 0}
	<!-- Fills the window under the two bars; the grid and what goes with it are not drawn. -->
	<div class="slides" style:top="calc(var(--header-h, 0px) + {barsHeight}px)">
		<SlideshowView
			index={slideIndex}
			count={total}
			{photoAt}
			ensure={ensureRange}
			held={openIndex != null}
			onindex={showSlide}
			oninfo={() => (openIndex = openIndex == null ? slideIndex : null)}
			onstar={toggleStar}
		/>
		{#if failed}<p class="error">{failed}</p>{/if}
	</div>
{:else}
{#if total > 0}
	<!-- Keeps a row wider than the page, while it is being laid out again, from scrolling it sideways. -->
	<div class="clip">
	<div class="months" bind:this={gridEl} bind:clientWidth={gridWidth} style="--filters-h: {barsHeight}px; --tile-h: {tileSize}px">
		{#each layout.months as month, mi (month.key)}
			<section class="month" style:height="{month.height}px">
				{#if layout.head}<h2>{labels[mi]}</h2>{/if}
				<div class="grid" class:picking={picked.length > 0 || chosen.size > 0}>
					{#each drawn.get(mi) ?? [] as row (row.r)}
						<div class="row" style:top="{row.r * (tileSize + GAP)}px">
							{#each row.cells as cell (cell.c)}
								{@const photo = photoAt(cell.index)}
								{#if showFaces}
									{@const face = photo?.faces?.[cell.face]}
									<div class="tile face" class:picked={face != null && picked.includes(face)} aria-current={openIndex === cell.index ? 'true' : undefined}>
										{#if photo && face != null}
											<button type="button" class="open" title={formatDate(photo.taken_at)} onclick={(e) => onFaceClick(e, face, cell.index)}>
												<img src="/api/faces/{face}" alt="Face from {formatDate(photo.taken_at)}" loading="lazy" />
											</button>
											<button
												type="button"
												class="check"
												aria-label="Select this face"
												aria-pressed={picked.includes(face)}
												onclick={(e) => togglePick(face, cell.index, e.shiftKey)}
											>
												<Check size={14} strokeWidth={3} aria-hidden="true" />
											</button>
										{/if}
									</div>
								{:else}
									{@const on = photo != null && chosen.has(photo.id)}
									<div class="tile" class:picked={on} style:width="{cell.width}px" aria-current={openIndex === cell.index ? 'true' : undefined}>
										<button
											type="button"
											class="open"
											title={photo && formatDate(photo.taken_at)}
											aria-label={photo ? undefined : 'Photo'}
											onclick={(e) => onPhotoClick(e, photo, cell.index)}
										>
											{#if photo}
												<img src="/api/photos/{photo.id}/thumb" alt="{photo.video ? 'Video' : 'Photo'} from {formatDate(photo.taken_at)}" loading="lazy" />
											{/if}
										</button>
										{#if photo?.video}
											<span class="video" title="Video"><Play size={11} aria-hidden="true" /></span>
										{/if}
										{#if photo}
											<button
												type="button"
												class="check"
												aria-label="Select this photo"
												aria-pressed={on}
												onclick={(e) => toggleChosen(photo.id, cell.index, e.shiftKey)}
											>
												<Check size={14} strokeWidth={3} aria-hidden="true" />
											</button>
											<button
												type="button"
												class="star"
												aria-label="Starred"
												aria-pressed={photo.starred === 1}
												title={photo.starred ? 'Remove from Starred' : 'Add to Starred'}
												onclick={() => toggleStar(photo)}
											>
												<Star size={14} aria-hidden="true" />
											</button>
										{/if}
									</div>
								{/if}
							{/each}
						</div>
					{/each}
				</div>
			</section>
		{/each}
	</div>
	</div>
	{#if ticks.length}
		<!-- An overlay scrollbar is drawn over the strip, so the labels keep clear of it (--pad). -->
		<nav
			class="dates"
			class:on={scrolling}
			class:wide={months.length <= MONTH_TICKS}
			aria-label="Jump to date"
			style:--edge="{scrollbar}px"
			style:--pad="{scrollbar ? 0 : 12}px"
		>
			<div class="rail">
				{#each ticks as tick, i (tick.key)}
					{#if i}<span class="rule" style:top="{(ticks[i - 1].y + tick.y) / 2}px"></span>{/if}
					<button
						type="button"
						style:top="{tick.y}px"
						aria-current={tick.key === activeTick ? 'true' : undefined}
						onclick={() => window.scrollTo(0, tick.target)}
					>
						{tick.label}
					</button>
				{/each}
			</div>
		</nav>
	{/if}
{:else if !loading}
	<p class="empty">
		{#if collection && collection.count === 0}
			{#if collection.id === STARRED}
				No starred photos yet. Open a photo and click its star.
			{:else}
				This collection is empty. To add photos, open one and use Add to collection, or select several.
			{/if}
		{:else if similar && !similar.comparable}
			{#if similar.helperOutdated}
				The analysis helper is out of date and can't compare photos yet. Run <code>pnpm build:helper</code> and restart Everyphoto.
			{:else if similar.unscanned > 0}
				This photo hasn't been prepared for comparison yet. It will be shortly.
			{:else}
				This photo can't be compared with others: it is a video, it is no longer in the index, or it needs analyzing again from the Library page.
			{/if}
		{:else if hasFilter}
			No photos match these filters.
		{:else if (indexing.status?.counts.pending ?? 0) > 0}
			Indexing has started. Photos appear here as they are analyzed.
		{:else}
			No photos indexed yet. <a href="/library">Add a folder</a> to get started.
		{/if}
	</p>
{/if}
{/if}

{#if openIndex != null && shelfPhoto}
	<PhotoShelf
		photo={shelfPhoto}
		bind:index={() => openIndex ?? 0, (i) => (slideshow ? showSlide(i) : (openIndex = i))}
		count={total}
		people={allTags.filter((t) => t.type === 'person').map((t) => t.name)}
		{collections}
		oncollection={collectionChanged}
		onstar={() => shelfPhoto && toggleStar(shelfPhoto)}
		onclose={() => (openIndex = null)}
		onchange={loadTags}
		onplace={() => (geo || tripId != null) && void load()}
		onremove={removed}
	/>
{/if}

</div>

{#if placing}
	<SetLocationDialog ids={[...chosen]} onapply={placeChosen} onclose={() => (placing = false)} />
{/if}
{#if locationOpen}
	<LocationDialog initial={geo} query={query(false)} onapply={applyGeo} onclose={() => (locationOpen = false)} />
{/if}

<style>
	/* The shelf is fixed to the right edge; the page gives up that width so the grid reflows. */
	.page { --shelf-w: 372px; }
	.page.shelved { margin-right: var(--shelf-w); }
	@media (max-width: 800px) {
		.page.shelved { margin-right: 0; }
	}
	/* Both bars stick under the navigation and span main's padding so photos don't show beside them. */
	.filters {
		position: sticky;
		top: var(--header-h, 0px);
		z-index: 4;
		display: flex;
		flex-direction: column;
		gap: 10px;
		margin: calc(-1 * var(--main-pad-top, 24px)) calc(-1 * var(--main-pad-x, 32px)) 0;
		padding: var(--main-pad-top, 24px) var(--main-pad-x, 32px) 10px;
		background: var(--bg);
	}
	.bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
	/* Every control in the row is the height of a one-line search box. */
	.bar :global(.btn) { min-height: 44px; font-weight: 600; }
	.funnel { display: flex; color: var(--accent); }
	.tagbox {
		flex: 1 1 300px;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: center;
		box-sizing: border-box;
		min-height: 44px;
		min-width: 0;
		padding: 5px 6px 5px 14px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.tagbox:focus-within { border-color: var(--accent); }
	.glass { display: flex; margin-right: 2px; color: var(--muted); }
	.picker { position: relative; flex: 1 1 120px; min-width: 0; display: flex; align-items: center; }
	.picker input { flex: 1; min-width: 0; box-sizing: border-box; padding: 4px 2px; border: 0; background: none; }
	.picker input:focus { outline: none; }
	.clear {
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		padding: 0;
		border: 0;
		border-radius: 10px;
		background: none;
		color: var(--muted);
		cursor: pointer;
	}
	.clear:hover { color: var(--fg); background: var(--hover); }
	.suggestions {
		position: absolute;
		top: calc(100% + 10px);
		left: 0;
		z-index: 4;
		margin: 0;
		padding: 6px;
		list-style: none;
		min-width: 340px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
		box-shadow: var(--shadow-menu);
	}
	.suggestions button {
		display: flex;
		gap: 6px;
		align-items: center;
		width: 100%;
		min-height: 36px;
		border: 0;
		background: none;
		padding: 0 10px;
		border-radius: 8px;
		text-align: left;
		cursor: pointer;
	}
	.suggestions button.active, .suggestions button:hover { background: var(--hover); }
	.suggestions .n { margin-left: auto; padding-left: 12px; font-variant-numeric: tabular-nums; }
	.suggestions .not { color: var(--danger); font-weight: 600; }
	.swatch { width: 8px; height: 8px; border-radius: 2px; background: var(--object); }
	.swatch.person { background: var(--person); }
	.swatch.theme { background: var(--theme); }
	.swatch.text { background: var(--text-tag); }
	.swatch.trip { background: var(--trip); }
	.swatch.date { background: var(--muted); }
	.swatch.collection { background: var(--star); }
	.swatch.color { box-shadow: 0 0 0 1px var(--line); }
	.menu { display: flex; flex-direction: column; gap: 2px; min-width: 188px; }
	.menu button {
		display: flex;
		gap: 10px;
		align-items: center;
		min-height: 40px;
		border: 0;
		background: none;
		padding: 0 10px 0 30px;
		border-radius: 8px;
		font-size: 14.5px;
		font-weight: 500;
		text-align: left;
		white-space: nowrap;
		cursor: pointer;
	}
	.menu button:hover, .menu button:focus-visible, .menu button.on { background: var(--hover); }
	/* Tick on the one in effect. */
	.menu button[aria-current] { position: relative; font-weight: 600; }
	.menu button[aria-current]::before {
		content: '';
		position: absolute;
		left: 12px;
		top: 50%;
		width: 4px;
		height: 8px;
		margin-top: -6px;
		border: solid var(--accent);
		border-width: 0 2px 2px 0;
		transform: rotate(45deg);
	}
	.menu .n { margin-left: auto; font-weight: 400; font-variant-numeric: tabular-nums; }
	.menu hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--line); }
	/* The Filter menu: what can be filtered by, each opening a box of its own beside the menu. */
	.filter { width: 196px; }
	.filter button :global(svg) { flex: none; color: var(--muted); }
	.filter .what { flex: 1; }
	.filter .value { max-width: 80px; overflow: hidden; text-overflow: ellipsis; font-size: 13px; font-weight: 400; }
	.submenu {
		position: absolute;
		top: -1px;
		left: calc(100% + 6px);
		z-index: 1;
		box-sizing: border-box;
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
		box-shadow: var(--shadow-menu);
	}
	.submenu.colors { top: 41px; }
	@media (max-width: 760px) {
		.submenu, .submenu.colors { position: static; margin-top: 6px; box-shadow: none; }
	}
	.years { display: flex; flex-direction: column; gap: 2px; max-height: 232px; overflow-y: auto; }
	.custom { display: grid; gap: 6px; padding: 4px 8px 6px; }
	.custom label { display: grid; grid-template-columns: 40px 1fr; align-items: center; color: var(--muted); font-size: 14px; }
	.custom.on input { border-color: var(--accent); }
	.dots { display: inline-flex; gap: 3px; }
	.dots span { width: 10px; height: 10px; border-radius: 50%; box-shadow: 0 0 0 1px var(--line); }
	.colors { display: flex; flex-wrap: wrap; gap: 8px; width: 200px; padding: 12px; }
	.colors button {
		width: 30px;
		height: 30px;
		padding: 0;
		border: 1px solid rgb(27 33 30 / 0.18);
		border-radius: 50%;
		cursor: pointer;
	}
	.colors button:hover { transform: scale(1.1); }
	.colors button[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
	.naming {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 12px;
		align-items: center;
		margin: 0 0 16px;
		padding: 10px 14px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.naming label { font-weight: 600; }
	.naming input { width: 220px; }
	.naming .muted { font-size: 13px; }
	/* The second bar, under the first: `top` is set from the first one's height. The rule above it
	   is as wide as the grid, and the background as wide as the page. */
	.viewbar {
		position: sticky;
		z-index: 3;
		margin: 0 calc(-1 * var(--main-pad-x, 32px));
		padding: 0 var(--main-pad-x, 32px);
		background: var(--bg);
	}
	.viewbar .inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 16px; padding: 12px 0 10px; border-top: 1px solid var(--line); }
	.count { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 16px; min-width: 0; }
	.count h1 { margin: 0; font-size: 22px; letter-spacing: -0.01em; line-height: 1.3; font-variant-numeric: tabular-nums; }
	.controls { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; }
	.controls :global(.btn) { min-height: 38px; padding: 0 12px; font-size: 13.5px; }
	.controls :global(.btn .muted) { font-weight: 400; }
	.controls .menu { min-width: 120px; }
	.size { display: inline-flex; align-items: center; gap: 7px; color: var(--muted); }
	.size input { width: 92px; margin: 0; accent-color: var(--accent); cursor: pointer; }
	.segments.icons { border-radius: 11px; }
	.segments.icons button { width: 40px; height: 32px; padding: 0; border-radius: 8px; }
	.segments.icons button[aria-pressed='true'] { color: var(--accent); }
	.selection { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
	/* Menus of actions on the selection: no tick column, and a long list of tags scrolls. */
	.menu.plain { max-height: 320px; overflow-y: auto; }
	.menu.plain button { padding-left: 10px; }
	.menu.plain button:disabled { opacity: 0.5; cursor: default; }
	.menu.plain p { margin: 0; padding: 6px 8px; white-space: nowrap; }
	.menu .danger { color: var(--danger); font-weight: 600; }
	.wait { margin: 0; padding: 6px 8px; white-space: nowrap; }
	.selection > input { width: 200px; }
	.link { border: 0; background: none; color: var(--accent); font-weight: 600; cursor: pointer; padding: 0; }
	.error { color: var(--danger); }
	/* One row: chips that don't fit wrap onto a second line, which the fixed height clips.
	   The 3px padding (canceled by the margin) leaves room for focus outlines. */
	.facets {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		height: 30px;
		overflow: hidden;
		padding: 3px;
		margin: -3px -3px 13px;
	}
	.facets .lead { margin-right: 2px; font-size: 13px; line-height: 30px; }
	.clip { margin-inline: -6px; padding-inline: 6px; overflow-x: clip; }
	/* Heights here are set from the layout in timeline.ts: HEAD for a heading, GAP between tiles. */
	.month h2 {
		box-sizing: border-box;
		height: 44px;
		overflow: hidden;
		white-space: nowrap;
		position: sticky;
		top: calc(var(--header-h, 0px) + var(--filters-h, 0px));
		z-index: 2;
		margin: 0;
		padding: 12px 0 6px;
		background: var(--bg);
		text-transform: none;
		font-size: 17px;
	}
	.grid { position: relative; }
	/* The gap is GAP in timeline.ts. A row can be seen that far outside itself, for the ring round the open photo. */
	.grid .row { position: absolute; left: 0; right: 0; display: flex; gap: 6px; clip-path: inset(-6px); }
	.tile {
		position: relative;
		flex: none;
		height: var(--tile-h, 170px);
		padding: 0;
		border: 0;
		background: var(--placeholder);
		border-radius: 8px;
		cursor: pointer;
	}
	.tile[aria-current] { outline: 3px solid var(--accent); outline-offset: 2px; }
	.tile img { width: 100%; height: 100%; object-fit: cover; display: block; border-radius: 8px; }
	/* A tile is a button that opens it, with a tick over the corner to select it. */
	.tile .open { display: block; width: 100%; height: 100%; padding: 0; border: 0; border-radius: 8px; background: none; cursor: pointer; }
	.tile .open:focus-visible { outline-offset: -2px; }
	.tile .check, .tile .star {
		position: absolute;
		top: 6px;
		left: 6px;
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		padding: 0;
		border: 1.5px solid #fff;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.35);
		color: transparent;
		cursor: pointer;
		opacity: 0;
	}
	.tile:hover .check, .tile .check:focus-visible, .picking .check, .tile.picked .check { opacity: 1; }
	.tile .check[aria-pressed='true'] { background: var(--accent); color: var(--on-accent); }
	/* The star sits in the opposite corner: there on hover, and all the time once it is on. */
	.tile .star { left: auto; right: 6px; border: 0; color: #fff; }
	.tile:hover .star, .tile .star:focus-visible, .tile .star[aria-pressed='true'] { opacity: 1; }
	.tile .star[aria-pressed='true'] { color: #f2b91e; }
	.tile .star[aria-pressed='true'] :global(svg) { fill: currentColor; }
	.tile.picked { outline: 3px solid var(--accent); outline-offset: -3px; }
	/* Marks a video, whose tile is a still from it. */
	.tile .video {
		position: absolute;
		left: 6px;
		bottom: 6px;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		background: rgb(0 0 0 / 0.55);
		color: #fff;
		pointer-events: none;
	}
	.tile .video :global(svg) { fill: currentColor; }
	/* Face mode: square crops. */
	.tile.face { width: var(--tile-h, 170px); }
	/* Jump targets in a dark strip down the right edge of the window, over the header and beside
	   the scrollbar. The strip slides in while the page scrolls; .dates clips it so that it comes
	   out from the window's edge, or from under the shelf. Dark in both color schemes. */
	.dates {
		position: fixed;
		top: 0;
		bottom: 0;
		right: var(--edge, 0px);
		z-index: 6;
		width: calc(46px + var(--pad, 0px));
		overflow: hidden;
		visibility: hidden;
		transition: visibility 0s 220ms;
	}
	.dates.wide { width: calc(70px + var(--pad, 0px)); }
	.dates.on, .dates:hover, .dates:focus-within { visibility: visible; transition-delay: 0s; }
	.dates .rail {
		position: absolute;
		inset: 0;
		background: rgb(18 19 21 / 0.6);
		-webkit-backdrop-filter: blur(10px);
		backdrop-filter: blur(10px);
		transform: translateX(100%);
		transition: transform 220ms ease;
	}
	.dates.on .rail, .dates:hover .rail, .dates:focus-within .rail { transform: none; }
	.shelved .dates { right: var(--shelf-w); }
	@media (max-width: 800px) {
		.shelved .dates { display: none; }
	}
	.dates button {
		position: absolute;
		left: 0;
		right: var(--pad, 0px);
		transform: translateY(-50%);
		padding: 0;
		border: 0;
		background: none;
		color: rgb(255 255 255 / 0.62);
		font-size: 11px;
		line-height: 18px;
		font-variant-numeric: tabular-nums;
		text-align: center;
		white-space: nowrap;
		cursor: pointer;
	}
	.dates button:hover { color: #fff; }
	.dates button[aria-current] { color: #fff; font-weight: 700; }
	.dates .rule {
		position: absolute;
		left: 8px;
		right: calc(var(--pad, 0px) + 8px);
		height: 1px;
		background: rgb(255 255 255 / 0.16);
	}
	/* The slideshow takes the window under the sticky bars, and makes room for the shelf. */
	.slides { position: fixed; left: var(--sidebar-w, 0px); right: 0; bottom: 0; z-index: 1; }
	.shelved .slides { right: var(--shelf-w); }
	@media (max-width: 800px) {
		.shelved .slides { right: 0; }
	}
	.slides .error { position: absolute; top: 10px; left: 14px; z-index: 4; margin: 0; padding: 4px 10px; border-radius: 8px; background: var(--surface); }
	.empty { text-align: center; color: var(--muted); padding: 40px 0; }
	.empty a { color: var(--accent); }
</style>
