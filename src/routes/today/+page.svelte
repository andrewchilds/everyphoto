<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import Slideshow from '#lib/components/Slideshow.svelte';
	import { localDay, type TodaySection } from '#lib/today.ts';

	let sections = $state<TodaySection[]>([]);
	let date = $state('');
	let loaded = $state(false);
	let failed = $state<string | null>(null);

	async function load() {
		const today = localDay(new Date());
		const res = await api<{ date: string; sections: TodaySection[] }>(`/api/today?date=${today}`);
		sections = res.sections;
		date = res.date;
		loaded = true;
	}

	/** How long a photo stays up, and how long after one slideshow changes the next one does. */
	const HOLD = 6000;
	const STAGGER = 100;
	let tick = $state(0);

	onMount(() => {
		load().catch((e) => (failed = e.message));
		const slides = setInterval(() => document.hidden || tick++, HOLD);
		// Left open past midnight, it moves on to the new day's.
		const timer = setInterval(() => {
			if (loaded && !document.hidden && localDay(new Date()) !== date) load().catch(() => {});
		}, 60_000);
		return () => (clearInterval(timer), clearInterval(slides));
	});

	const day = (iso: string) => new Date(`${iso}T00:00:00`);
	const long = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
	const medium = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
	const monthDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long' });
	const KIND = { day: '', years: '', person: 'Person', trip: 'Trip', collection: 'Collection', random: 'From the whole library' };

	function about(s: TodaySection): string {
		if (s.kind === 'day') return `${monthDay.format(day(s.from!))} in earlier years`;
		const dates = s.from && s.to ? (s.from === s.to ? long.format(day(s.from)) : medium.formatRange(day(s.from), day(s.to))) : '';
		return [KIND[s.kind], dates].filter(Boolean).join(' · ');
	}
	const photos = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'photo' : 'photos'}`;
</script>

<div class="head">
	<h1>Today</h1>
	{#if date}<span class="muted">{long.format(day(date))}</span>{/if}
</div>
{#if failed}<p class="error">{failed}</p>{/if}

{#if loaded && !sections.length}
	<p class="muted">Nothing for today yet. Slideshows appear here once photos are indexed: from this day in earlier years, and of a person you have named, a trip and a collection, and a random handful.</p>
{/if}

<!-- Keyed by the day too, so a new day's slideshows start from their first photo. -->
<ul class="cards">
	{#each sections as s, i (`${date}:${s.key}`)}
		<li class="card">
			<Slideshow photos={s.photos} label={s.title} href={s.href} {tick} delay={i * STAGGER} />
			<div class="foot">
				<div>
					<strong>{s.title}</strong>
					<div class="muted about">{about(s)}</div>
				</div>
				{#if s.href}
					<a class="all" href={s.href}>{s.count > s.photos.length ? `All ${photos(s.count)}` : photos(s.count)}</a>
				{:else}
					<span class="muted all">{photos(s.count)}</span>
				{/if}
			</div>
		</li>
	{/each}
</ul>

<style>
	.head { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
	.head h1 { margin: 0; }
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 520px), 1fr)); gap: 20px; }
	.card { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 10px; display: grid; gap: 10px; align-content: start; }
	.foot { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 0 2px; }
	.foot strong { font-size: 20px; line-height: 1.3; }
	.about, .all { font-size: 13px; }
	.all { white-space: nowrap; }
	a.all { color: var(--muted); text-decoration: none; }
	a.all:hover { color: var(--fg); text-decoration: underline; }
	.error { color: var(--danger); }
</style>
