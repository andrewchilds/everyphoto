<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import PlaceSearch from '#lib/components/PlaceSearch.svelte';
	import { tripDates, type NamedPlace, type TripSuggestion } from '#lib/trips.ts';

	// The trips that could be made from folders named after places, each with its folders and the
	// place found for each one, to be put right before the trip is made.
	let {
		suggestions,
		onchange,
		onclose
	}: {
		suggestions: TripSuggestion[];
		/** A trip was made or a suggestion dismissed: the trips and the suggestions have changed. */
		onchange: () => Promise<void>;
		onclose: () => void;
	} = $props();

	let dialog: HTMLDialogElement;
	onMount(() => dialog.showModal());

	// What the user has changed, by suggestion: the name, and the place of a folder (null for none).
	let names = $state<Record<string, string>>({});
	let places = $state<Record<string, Record<string, NamedPlace | null>>>({});
	let busy = $state<string | null>(null);
	let failed = $state<{ key: string; message: string } | null>(null);
	/** What came of the last one made, shown where it was. */
	let made = $state<string | null>(null);

	type Stop = TripSuggestion['stops'][number];
	const placeOf = (s: TripSuggestion, stop: Stop) => (places[s.key] && stop.dir in places[s.key] ? places[s.key][stop.dir] : stop.place);
	const placed = (s: TripSuggestion) => s.stops.filter((stop) => placeOf(s, stop));
	function setPlace(s: TripSuggestion, stop: Stop, place: NamedPlace | null) {
		places[s.key] = { ...places[s.key], [stop.dir]: place };
	}

	const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`);
	const short = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
	const stopDates = (stop: Stop) =>
		!stop.start_at || !stop.end_at ? '' : stop.start_at.slice(0, 10) === stop.end_at.slice(0, 10) ? short.format(day(stop.start_at)) : short.formatRange(day(stop.start_at), day(stop.end_at));
	const photos = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'photo' : 'photos'}`;

	async function run(s: TripSuggestion, body: object, done: (res: { trip?: number | null }) => string | null) {
		busy = s.key;
		failed = null;
		made = null;
		try {
			const res = await api<{ trip?: number | null }>('/api/trips/suggestions', { key: s.key, ...body });
			await onchange();
			made = done(res);
			if (!suggestions.length && !made) dialog.close();
		} catch (e) {
			failed = { key: s.key, message: (e as Error).message };
		}
		busy = null;
	}

	function create(s: TripSuggestion) {
		const name = (names[s.key] ?? s.name).trim();
		const changed = Object.entries(places[s.key] ?? {}).map(([dir, p]) => (p ? { dir, lat: p.lat, lon: p.lon } : { dir, lat: null }));
		void run(s, { name, places: changed }, (res) =>
			res.trip != null
				? `Made the trip “${name}”.`
				: 'The photos have their places, but they did not make a trip: too close to home, or too few of them.'
		);
	}
</script>

<dialog bind:this={dialog} onclose={onclose} aria-labelledby="suggest-title">
	<header>
		<h2 id="suggest-title">Possible trips</h2>
		<button class="btn" type="button" onclick={() => dialog.close()}>Close</button>
	</header>
	<div class="body">
		<p class="muted intro">
			These photos have no GPS position, but their folders are named after places. Making a trip puts each photo at the place beside its
			folder, on the map and in the trip. The files are not changed.
		</p>
		{#if made}<p class="made">{made}</p>{/if}
		{#each suggestions as s (s.key)}
			{@const n = placed(s).length}
			<section>
				<div class="top">
					<div class="covers">
						{#each s.covers as id (id)}<img src="/api/photos/{id}/thumb" alt="" loading="lazy" />{/each}
					</div>
					<div class="about">
						<input
							class="name"
							type="text"
							maxlength="100"
							aria-label="Name of the trip"
							value={names[s.key] ?? s.name}
							oninput={(e) => (names[s.key] = e.currentTarget.value)}
						/>
						<div>{tripDates(s)} <span class="muted">· {photos(s.count)}</span></div>
						<div class="muted path" title={s.folder}>{s.folder}</div>
					</div>
				</div>
				<table>
					<thead>
						<tr><th>Folder</th><th class="num">Photos</th><th>Taken</th><th>Place</th></tr>
					</thead>
					<tbody>
						{#each s.stops as stop (stop.dir)}
							<tr class:none={!placeOf(s, stop)}>
								<td class="folder" title={stop.dir}>{stop.folder}</td>
								<td class="num">{stop.count.toLocaleString()}</td>
								<td class="when">{stopDates(stop)}</td>
								<td class="where">
									<PlaceSearch place={placeOf(s, stop)} label="Place for {stop.folder}" placeholder="No place" onpick={(p) => setPlace(s, stop, p)} />
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
				{#if n < s.stops.length}
					<p class="muted note">
						{s.stops.length - n} of {s.stops.length} folders have no place. Type one in, or leave them: photos taken during the trip are part of it
						either way.
					</p>
				{/if}
				{#if failed?.key === s.key}<p class="error">{failed.message}</p>{/if}
				<div class="actions">
					<button class="btn primary" type="button" disabled={busy != null || !n} onclick={() => create(s)}>
						{busy === s.key ? 'Working…' : 'Create trip'}
					</button>
					<button class="btn" type="button" disabled={busy != null} onclick={() => run(s, { dismiss: true }, () => null)}>Not a trip</button>
				</div>
			</section>
		{:else}
			{#if !made}<p class="muted">Nothing more to suggest.</p>{/if}
		{/each}
	</div>
</dialog>

<style>
	dialog {
		width: min(820px, calc(100vw - 32px));
		max-width: none;
		max-height: calc(100vh - 48px);
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--surface);
		color: var(--fg);
		overflow: hidden;
	}
	dialog[open] { display: flex; flex-direction: column; }
	dialog::backdrop { background: rgb(0 0 0 / 0.5); }
	header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
	header h2 { margin: 0; font-size: 17px; text-transform: none; }
	.body { overflow-y: auto; padding: 4px 16px 16px; }
	.intro { margin: 12px 0 0; max-width: 70ch; }
	.made { margin: 12px 0 0; padding: 8px 10px; border-radius: 6px; background: var(--hover); }
	section { padding: 16px 0; }
	section + section { border-top: 1px solid var(--line); }
	.top { display: flex; gap: 12px; align-items: center; }
	.covers { flex: none; display: grid; grid-template-columns: repeat(2, 44px); grid-auto-rows: 33px; gap: 2px; border-radius: 4px; overflow: hidden; background: var(--hover); }
	.covers img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.about { flex: 1; min-width: 0; display: grid; gap: 3px; }
	.name { width: min(100%, 360px); font-weight: 600; }
	.path { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	table { width: 100%; margin-top: 12px; border-collapse: collapse; table-layout: fixed; }
	th { padding: 0 8px 4px 0; text-align: left; font-size: 12px; font-weight: 600; color: var(--muted); }
	td { padding: 3px 8px 3px 0; vertical-align: middle; }
	th:nth-child(2) { width: 64px; }
	th:nth-child(3) { width: 110px; }
	th:last-child, td:last-child { width: 46%; padding-right: 0; }
	.num { text-align: right; font-variant-numeric: tabular-nums; }
	th.num { text-align: right; }
	.folder { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.when { color: var(--muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
	tr.none .folder, tr.none .num { color: var(--muted); }
	.note { margin: 8px 0 0; font-size: 13px; }
	.actions { display: flex; gap: 8px; margin-top: 12px; }
	.primary { border-color: var(--accent); color: var(--accent); }
	.error { color: var(--danger); margin: 8px 0 0; }
</style>
