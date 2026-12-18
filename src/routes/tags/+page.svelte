<script lang="ts">
	import { onMount } from 'svelte';
	import { api, TAG_TYPES, type Tag } from '#lib/client.ts';
	import { STARRED, type Collection } from '#lib/collections.ts';
	import TagChip from '#lib/components/TagChip.svelte';
	import { localDay } from '#lib/today.ts';

	let tags = $state<Tag[]>([]);
	let loaded = $state(false);
	let search = $state('');
	// Filters that aren't tags but are used like them: this day in every year, and Starred.
	const day = localDay(new Date()).slice(5);
	let onThisDay = $state<number>();
	let starred = $state<number>();

	onMount(async () => {
		void api<{ ids: number[] }>(`/api/photos/ids?day=${day}`).then((res) => (onThisDay = res.ids.length));
		void api<{ collections: Collection[] }>('/api/collections').then(
			(res) => (starred = res.collections.find((c) => c.id === STARRED)?.count)
		);
		tags = (await api<{ tags: Tag[] }>('/api/tags')).tags;
		loaded = true;
	});

	let needle = $derived(search.trim().toLowerCase());
	let special = $derived(
		[
			{ tag: { type: 'date', name: 'On this day', count: onThisDay }, href: `/?day=${day}` },
			{ tag: { type: 'collection', name: 'Starred', count: starred }, href: `/?collection=${STARRED}` }
		].filter((s) => !needle || s.tag.name.toLowerCase().includes(needle))
	);
	// A tag's chip grows with the logarithm of its count, from SMALL for one photo to LARGE for
	// the most common tag. The scale is the whole list's, so it stays put while searching.
	const SMALL = 13;
	const LARGE = 24;
	let most = $derived(Math.log(Math.max(2, ...tags.filter((t) => t.type !== 'person').map((t) => t.count))));
	const sizeOf = (count: number) =>
		Math.round((SMALL + (LARGE - SMALL) * Math.min(1, Math.log(Math.max(1, count)) / most)) * 2) / 2;
	// A type shows its CAP most common tags until "Show more" is clicked. A search shows every match.
	const CAP = 50;
	let expanded = $state<Record<string, boolean>>({});
	// People have a page of their own.
	let groups = $derived(
		TAG_TYPES.filter((type) => type !== 'person').map((type) => ({
			type,
			tags: tags.filter((t) => t.type === type && (!needle || t.name.toLowerCase().includes(needle)))
		}))
	);
</script>

<div class="head">
	<h1>Tags</h1>
	<input type="search" placeholder="Find a tag" aria-label="Find a tag" bind:value={search} />
</div>

{#if special.length}
	<div class="tags special">
		{#each special as s (s.href)}
			<TagChip tag={s.tag} href={s.href} />
		{/each}
	</div>
{/if}

{#if loaded && tags.length === 0}
	<p class="muted">No tags yet. They appear as photos are analyzed.</p>
{/if}

<div class="groups">
	{#each groups as group (group.type)}
		{#if group.tags.length}
			{@const all = needle !== '' || expanded[group.type]}
			{@const more = group.tags.length - CAP}
			<section>
				<h2>{group.type} <span class="muted">{group.tags.length.toLocaleString()}</span></h2>
				<div class="tags">
					{#each all ? group.tags : group.tags.slice(0, CAP) as tag (tag.id)}
						<TagChip {tag} href="/?tags={tag.id}" size={sizeOf(tag.count)} />
					{/each}
				</div>
				{#if more > 0 && !needle}
					<button class="btn more" type="button" aria-expanded={!!expanded[group.type]} onclick={() => (expanded[group.type] = !expanded[group.type])}>
						{expanded[group.type] ? 'Show fewer' : `Show ${more.toLocaleString()} more`}
					</button>
				{/if}
			</section>
		{/if}
	{/each}
</div>

<style>
	.head { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
	.head h1 { margin: 0; }
	.tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
	.special { margin-top: 16px; }
	/* Two columns of types, side by side in pairs; one column where there isn't room for two. */
	.groups { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 40px; align-items: start; }
	@media (max-width: 1100px) {
		.groups { grid-template-columns: minmax(0, 1fr); }
	}
	h2 .muted { font-weight: 400; margin-left: 4px; }
	.more { margin-top: 12px; }
</style>
