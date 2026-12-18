<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import SearchField from '#lib/components/SearchField.svelte';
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
	const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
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
	// A card is two columns wide when most of its photos are wider than they are tall, so they
	// fill it without much lost. It keeps that width as the photos change.
	const wide = (s: TodaySection) => s.photos.filter((p) => (p.width ?? 0) > (p.height ?? 0)).length * 2 > s.photos.length;
</script>

<div class="today">
	<SearchField />
	<div class="page-head">
		<div>
			<h1>Today</h1>
			<p>{date ? `${full.format(day(date))} · ` : ''}Photos from this day and this week in earlier years</p>
		</div>
	</div>
	{#if failed}<p class="error">{failed}</p>{/if}

	{#if loaded && !sections.length}
		<p class="muted">Nothing for today yet. Slideshows appear here once photos are indexed: from this day in earlier years, and of a person you have named, a trip and a collection, and a random handful.</p>
	{/if}

	<!-- Keyed by the day too, so a new day's slideshows start from their first photo. -->
	<div class="fit">
		<ul class="cards">
			{#each sections as s, i (`${date}:${s.key}`)}
				<li class="card" class:wide={wide(s)}>
					<Slideshow photos={s.photos} label={s.title} href={s.href} {tick} delay={i * STAGGER} />
					<div class="foot">
						<div class="title">
							<h2>{s.title}</h2>
							{#if s.href}
								<a class="all" href={s.href}>{s.count > s.photos.length ? `All ${photos(s.count)}` : photos(s.count)}</a>
							{:else}
								<span class="muted all">{photos(s.count)}</span>
							{/if}
						</div>
						<p>{about(s)}</p>
					</div>
				</li>
			{/each}
		</ul>
	</div>
</div>

<style>
	.today { display: flex; flex-direction: column; gap: 24px; }
	.today > p { margin: 0; }
	.fit { container-type: inline-size; }
	/* A wide card goes where there are two columns free, and a narrow one after it fills the gap. */
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); grid-auto-flow: dense; gap: 20px; }
	.card { display: flex; flex-direction: column; overflow: hidden; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; }
	.card.wide { grid-column: span 2; }
	/* With room for one column only, every card has it. */
	@container (max-width: 499px) {
		.card.wide { grid-column: auto; }
	}
	.foot { display: flex; flex-direction: column; gap: 3px; padding: 14px 16px 16px; }
	.title { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
	.title h2 { margin: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-transform: none; }
	.all { font-size: 13.5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
	.foot p { margin: 0; font-size: 13.5px; color: var(--muted); }
	.error { color: var(--danger); }
</style>
