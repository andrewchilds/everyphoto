<script lang="ts">
	import { onMount } from 'svelte';
	import { api, TAG_TYPES, type Tag } from '#lib/client.ts';
	import TagChip from '#lib/components/TagChip.svelte';

	let tags = $state<Tag[]>([]);
	let loaded = $state(false);
	let search = $state('');
	let showUnnamed = $state(false);

	onMount(async () => {
		tags = (await api<{ tags: Tag[] }>('/api/tags')).tags;
		loaded = true;
	});

	let needle = $derived(search.trim().toLowerCase());
	let unnamedCount = $derived(tags.filter((t) => t.type === 'person' && t.auto).length);
	let groups = $derived(
		TAG_TYPES.map((type) => ({
			type,
			tags: tags.filter(
				(t) =>
					t.type === type &&
					(showUnnamed || !t.auto) &&
					(!needle || t.name.toLowerCase().includes(needle))
			)
		}))
	);
</script>

<div class="head">
	<h1>Tags</h1>
	<input type="search" placeholder="Find a tag" aria-label="Find a tag" bind:value={search} />
</div>

{#if loaded && tags.length === 0}
	<p class="muted">No tags yet. They appear as photos are analysed.</p>
{/if}

{#each groups as group}
	{#if group.tags.length || (group.type === 'person' && unnamedCount)}
		<h2>{group.type} <span class="muted">{group.tags.length}</span></h2>
		{#if group.type === 'person' && unnamedCount}
			<p class="muted note">
				{unnamedCount} unnamed {unnamedCount === 1 ? 'person' : 'people'} detected.
				<a href="/people">Name them</a> or
				<label><input type="checkbox" bind:checked={showUnnamed} /> show them here</label>
			</p>
		{/if}
		<div class="tags">
			{#each group.tags as tag (tag.id)}
				<TagChip {tag} href="/?tags={tag.id}" />
			{/each}
		</div>
	{/if}
{/each}

<style>
	.head { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
	.head h1 { margin: 0; }
	.tags { display: flex; flex-wrap: wrap; gap: 6px; }
	.note { margin: 0 0 8px; }
	.note a { color: var(--accent); }
	h2 .muted { font-weight: 400; margin-left: 4px; }
</style>
