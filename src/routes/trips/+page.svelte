<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import CardTitle from '#lib/components/CardTitle.svelte';
	import SearchField from '#lib/components/SearchField.svelte';
	import TripSuggestions from '#lib/components/TripSuggestions.svelte';
	import TripTimeline from '#lib/components/TripTimeline.svelte';
	import { tripDates, type Trip, type TripSuggestion } from '#lib/trips.ts';

	/** Enough photo ids for the timeline to fill a long trip; the cards show four of them. */
	const COVERS = 60;
	const VIEW_KEY = 'everyphoto.tripsView';
	const VIEWS = { cards: 'Cards', timeline: 'Timeline' } as const;
	type View = keyof typeof VIEWS;

	function storedView(): View {
		try {
			return localStorage.getItem(VIEW_KEY) === 'timeline' ? 'timeline' : 'cards';
		} catch {
			return 'cards';
		}
	}
	let view = $state(storedView());
	function show(v: View) {
		view = v;
		try {
			localStorage.setItem(VIEW_KEY, v);
		} catch {
			// The choice lasts until the page is left.
		}
	}

	let trips = $state<Trip[]>([]);
	/** The ones taken off the list with "Not a trip". */
	let hidden = $state<Trip[]>([]);
	let loaded = $state(false);
	let failed = $state<string | null>(null);

	/** Trips that could be made from folders named after places. */
	let suggestions = $state<TripSuggestion[]>([]);
	let suggesting = $state(false);

	async function load() {
		({ trips, hidden } = await api<{ trips: Trip[]; hidden: Trip[] }>(`/api/trips?covers=${COVERS}`));
		loaded = true;
	}
	async function loadSuggestions() {
		({ suggestions } = await api<{ suggestions: TripSuggestion[] }>('/api/trips/suggestions'));
	}
	onMount(() => {
		load().catch((e) => (failed = e.message));
		// The page does without them if they can't be had.
		loadSuggestions().catch(() => {});
	});

	// Latest first, as the trips are.
	let years = $derived.by(() => {
		const out: { year: string; trips: Trip[] }[] = [];
		for (const t of trips) {
			const year = t.start_at.slice(0, 4);
			if (out.at(-1)?.year === year) out.at(-1)!.trips.push(t);
			else out.push({ year, trips: [t] });
		}
		return out;
	});

	let summary = $derived.by(() => {
		const count = `${trips.length.toLocaleString()} ${trips.length === 1 ? 'trip' : 'trips'}`;
		const [first, last] = [trips.at(-1)?.start_at.slice(0, 4), trips[0]?.start_at.slice(0, 4)];
		return first === last ? `${count}, ${first}` : `${count}, ${first} to ${last}`;
	});

	const days = (t: Trip) => {
		const n = Math.round((Date.parse(t.end_at.slice(0, 10)) - Date.parse(t.start_at.slice(0, 10))) / 86400e3) + 1;
		return `${n} ${n === 1 ? 'day' : 'days'}`;
	};
	/** Four photos from across the trip. */
	const covers = (t: Trip) => {
		const ids = t.covers ?? [];
		const n = Math.min(4, ids.length);
		return Array.from({ length: n }, (_, i) => ids[Math.floor(((i + 0.5) * ids.length) / n)]);
	};
	const places = (t: Trip) => (t.places.length > 5 ? `${t.places.slice(0, 5).join(', ')} and ${t.places.length - 5} more` : t.places.join(', '));

	// An empty name gives the trip its automatic one back.
	async function rename(t: Trip, name: string) {
		failed = null;
		try {
			await api(`/api/trips/${t.id}`, { name });
		} catch (e) {
			failed = (e as Error).message;
		}
		await load();
	}

	/** Take a trip off the list, or put it back. */
	async function hide(t: Trip, on: boolean) {
		failed = null;
		try {
			await api(`/api/trips/${t.id}`, { hidden: on });
		} catch (e) {
			failed = (e as Error).message;
		}
		await load();
	}
</script>

<div class="trips">
<SearchField />
<div class="page-head">
	<div>
		<h1>Trips</h1>
		{#if trips.length}<p>{summary}</p>{/if}
	</div>
	<div class="tools">
		{#if suggestions.length}
			<button class="btn possible" type="button" onclick={() => (suggesting = true)}>
				{suggestions.length} possible {suggestions.length === 1 ? 'trip' : 'trips'} found in folder names
			</button>
		{/if}
		{#if trips.length}
			<div class="segments" role="group" aria-label="View">
				{#each Object.entries(VIEWS) as [v, label] (v)}
					<button type="button" aria-pressed={view === v} onclick={() => show(v as View)}>{label}</button>
				{/each}
			</div>
		{/if}
	</div>
</div>
{#if suggesting}
	<TripSuggestions {suggestions} onchange={() => Promise.all([load(), loadSuggestions()]).then(() => {})} onclose={() => (suggesting = false)} />
{/if}
{#if failed}<p class="error">{failed}</p>{/if}

{#if loaded && !trips.length && !hidden.length}
	<p class="muted">No trips found yet. They are worked out from photos with a position, so there are none until some are indexed.</p>
{/if}

{#if view === 'timeline'}
	<TripTimeline {trips} />
{/if}
{#each view === 'cards' ? years : [] as y (y.year)}
	<section>
	<h2>{y.year}</h2>
	<ul class="cards">
		{#each y.trips as t (t.id)}
			<li class="card">
				<a class="covers" href="/?trip={t.id}" aria-label="Photos from {t.name}">
					{#each covers(t) as id (id)}
						<img src="/api/photos/{id}/thumb" alt="" loading="lazy" />
					{/each}
				</a>
				<div class="body">
				<CardTitle
					name={t.name}
					href="/?trip={t.id}"
					placeholder={t.auto_name}
					onrename={(name) => rename(t, name)}
					reset={t.name === t.auto_name ? undefined : `Use "${t.auto_name}"`}
					onreset={() => rename(t, '')}
					actions={[{ label: 'Not a trip', hint: 'Take it off this list. The photos stay where they are.', run: () => hide(t, true) }]}
				/>
				<div class="foot">
					<span>{tripDates(t)}</span>
					<span class="muted">{days(t)} · {t.count.toLocaleString()} {t.count === 1 ? 'photo' : 'photos'}</span>
				</div>
				{#if t.places.length > 1}<div class="places muted">{places(t)}</div>{/if}
				</div>
			</li>
		{/each}
	</ul>
	</section>
{/each}

{#if hidden.length}
	<details class="hidden">
		<summary class="muted">{hidden.length} not {hidden.length === 1 ? 'a trip' : 'trips'}</summary>
		<ul>
			{#each hidden as t (t.id)}
				<li>
					<a href="/?trip={t.id}">{t.name}</a>
					<span class="muted">{tripDates(t)}</span>
					<button class="btn" type="button" onclick={() => hide(t, false)}>Show again</button>
				</li>
			{/each}
		</ul>
	</details>
{/if}
</div>

<style>
	.trips { display: flex; flex-direction: column; gap: 24px; }
	.trips > p { margin: 0; }
	.tools { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
	.possible { min-height: 44px; border-color: var(--accent); color: var(--accent); }
	section h2 { margin: 0 0 12px; font-size: 20px; font-variant-numeric: tabular-nums; }
	.hidden { font-size: 13.5px; }
	.hidden summary { cursor: pointer; width: fit-content; }
	.hidden ul { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 6px; }
	.hidden li { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
	.hidden a { color: inherit; font-weight: 600; }
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 20px; }
	.card { display: flex; flex-direction: column; padding: 8px; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; }
	.covers { display: grid; grid-template-columns: repeat(2, 1fr); gap: 3px; grid-auto-rows: minmax(0, 1fr); height: 225px; border-radius: 10px; overflow: hidden; background: var(--placeholder); }
	.covers img { width: 100%; height: 100%; min-height: 0; object-fit: cover; display: block; }
	/* One or three covers: the first spans the full width. */
	.covers img:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
	.covers:hover img { opacity: 0.92; }
	.body { display: flex; flex-direction: column; gap: 2px; padding: 12px 8px 6px; }
	.foot { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 13.5px; }
	.places { font-size: 13.5px; }
	.error { color: var(--danger); }
</style>
