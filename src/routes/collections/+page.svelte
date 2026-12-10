<script lang="ts">
	import { onMount } from 'svelte';
	import Star from '@lucide/svelte/icons/star';
	import { api } from '#lib/client.ts';
	import { STARRED, type Collection } from '#lib/collections.ts';

	let collections = $state<Collection[]>([]);
	let loaded = $state(false);
	let failed = $state<string | null>(null);
	let newName = $state('');
	// The collection whose Delete button is waiting for its confirming click.
	let confirming = $state<number | null>(null);

	async function load() {
		collections = (await api<{ collections: Collection[] }>('/api/collections')).collections;
		loaded = true;
	}
	onMount(() => load().catch((e) => (failed = e.message)));

	/** Run a change, then show the list as it now is. */
	async function change(request: () => Promise<unknown>) {
		failed = null;
		confirming = null;
		try {
			await request();
		} catch (e) {
			failed = (e as Error).message;
		}
		await load();
	}

	function create(e: SubmitEvent) {
		e.preventDefault();
		const name = newName.trim();
		if (!name) return;
		if (collections.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
			failed = `There is already a collection called "${name}"`;
			return;
		}
		void change(() => api('/api/collections', { name }).then(() => (newName = '')));
	}

	function rename(c: Collection, input: HTMLInputElement) {
		const name = input.value.trim();
		if (!name || name === c.name) {
			input.value = c.name;
			return;
		}
		// A refused name leaves the list as it was, so put the old one back in the box.
		void change(() => api(`/api/collections/${c.id}`, { name })).then(() => failed && (input.value = c.name));
	}
</script>

<div class="head">
	<h1>Collections</h1>
	<form onsubmit={create}>
		<input type="text" placeholder="New collection" aria-label="Name for a new collection" autocomplete="off" maxlength="100" bind:value={newName} />
		<button class="btn" type="submit" disabled={!newName.trim()}>Create</button>
	</form>
</div>
<p class="muted intro">
	Groups of photos you put together. To add photos, open one and use Add to collection, or select several on the
	Photos page. The star on a photo puts it in Starred.
</p>
{#if failed}<p class="error">{failed}</p>{/if}

{#if loaded}
	<ul class="cards">
		{#each collections as c (c.id)}
			<li class="card">
				<a class="covers" href="/?collection={c.id}" aria-label="Photos in {c.name}">
					{#each c.covers ?? [] as id (id)}
						<img src="/api/photos/{id}/thumb" alt="" loading="lazy" />
					{/each}
				</a>
				{#if c.id === STARRED}
					<strong class="starred"><Star size={15} aria-hidden="true" /> {c.name}</strong>
				{:else}
					<input
						type="text"
						aria-label="Collection name"
						maxlength="100"
						value={c.name}
						onchange={(e) => rename(c, e.currentTarget)}
						onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
					/>
				{/if}
				<div class="foot">
					<span class="muted">{c.count.toLocaleString()} {c.count === 1 ? 'photo' : 'photos'}</span>
					{#if c.count > 0}
						<a class="link similar" href="/collections/{c.id}/similar" title="Photos outside this collection that look like the ones in it">Find similar</a>
					{/if}
					{#if c.id !== STARRED}
						{#if confirming === c.id}
							<button class="link danger" type="button" onblur={() => (confirming = null)} onclick={() => change(() => api(`/api/collections/${c.id}`, undefined, 'DELETE'))}>
								Confirm delete
							</button>
						{:else}
							<button class="link" type="button" title="Delete this collection. Its photos stay in Everyphoto." onclick={() => (confirming = c.id)}>Delete…</button>
						{/if}
					{/if}
				</div>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.head { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
	.head h1 { margin: 0; }
	.head form { display: flex; gap: 8px; }
	.intro { max-width: 70ch; }
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
	.card { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 10px; display: grid; gap: 8px; align-content: start; }
	.covers { display: grid; grid-template-columns: repeat(2, 1fr); gap: 3px; grid-auto-rows: minmax(0, 1fr); aspect-ratio: 3 / 2; border-radius: 4px; overflow: hidden; background: var(--hover); }
	.covers img { width: 100%; height: 100%; min-height: 0; object-fit: cover; display: block; }
	/* One or three covers: the first spans the full width. */
	.covers img:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
	.covers:hover img { opacity: 0.9; }
	.starred { display: flex; align-items: center; gap: 6px; min-height: 33px; padding: 0 2px; }
	.starred :global(svg) { color: var(--star); fill: currentColor; }
	.foot { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; font-size: 12px; }
	.link { border: 0; background: none; padding: 0; color: var(--muted); cursor: pointer; }
	.link.similar { margin-right: auto; text-decoration: none; }
	.link.similar::before { content: '· '; }
	.link:hover { color: var(--fg); text-decoration: underline; }
	.link.danger { color: var(--danger); font-weight: 600; }
	.error { color: var(--danger); }
</style>
