<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import { tripDates, type Trip } from '#lib/trips.ts';

	let trips = $state<Trip[]>([]);
	let loaded = $state(false);
	let failed = $state<string | null>(null);

	async function load() {
		trips = (await api<{ trips: Trip[] }>('/api/trips')).trips;
		loaded = true;
	}
	onMount(() => load().catch((e) => (failed = e.message)));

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

	const days = (t: Trip) => {
		const n = Math.round((Date.parse(t.end_at.slice(0, 10)) - Date.parse(t.start_at.slice(0, 10))) / 86400e3) + 1;
		return `${n} ${n === 1 ? 'day' : 'days'}`;
	};
	const places = (t: Trip) => (t.places.length > 5 ? `${t.places.slice(0, 5).join(', ')} and ${t.places.length - 5} more` : t.places.join(', '));

	async function rename(t: Trip, input: HTMLInputElement) {
		const name = input.value.trim();
		if (name === t.name) {
			input.value = t.name;
			return;
		}
		failed = null;
		try {
			await api(`/api/trips/${t.id}`, { name });
		} catch (e) {
			failed = (e as Error).message;
		}
		await load();
		// Emptied, it has its automatic name back; refused, the one it had.
		input.value = trips.find((x) => x.id === t.id)?.name ?? t.name;
	}
</script>

<h1>Trips</h1>
{#if failed}<p class="error">{failed}</p>{/if}

{#if loaded && !trips.length}
	<p class="muted">No trips found yet. They are worked out from photos with a GPS position, so there are none until some are indexed.</p>
{/if}

{#each years as y (y.year)}
	<h2>{y.year}</h2>
	<ul class="cards">
		{#each y.trips as t (t.id)}
			<li class="card">
				<a class="covers" href="/?trip={t.id}" aria-label="Photos from {t.name}">
					{#each t.covers ?? [] as id (id)}
						<img src="/api/photos/{id}/thumb" alt="" loading="lazy" />
					{/each}
				</a>
				<input
					type="text"
					aria-label="Trip name"
					maxlength="100"
					placeholder={t.auto_name}
					title={t.name === t.auto_name ? undefined : `Named automatically: ${t.auto_name}`}
					value={t.name}
					onchange={(e) => rename(t, e.currentTarget)}
					onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
				/>
				<div class="foot">
					<span>{tripDates(t)}</span>
					<span class="muted">{days(t)} · {t.count.toLocaleString()} {t.count === 1 ? 'photo' : 'photos'}</span>
				</div>
				{#if t.places.length > 1}<div class="places muted">{places(t)}</div>{/if}
			</li>
		{/each}
	</ul>
{/each}

<style>
	h2 { font-variant-numeric: tabular-nums; }
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
	.card { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 10px; display: grid; gap: 8px; align-content: start; }
	.covers { display: grid; grid-template-columns: repeat(2, 1fr); gap: 3px; grid-auto-rows: minmax(0, 1fr); aspect-ratio: 3 / 2; border-radius: 4px; overflow: hidden; background: var(--hover); }
	.covers img { width: 100%; height: 100%; min-height: 0; object-fit: cover; display: block; }
	/* One or three covers: the first spans the full width. */
	.covers img:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
	.covers:hover img { opacity: 0.9; }
	.foot { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 12px; }
	.places { font-size: 12px; }
	.error { color: var(--danger); }
</style>
