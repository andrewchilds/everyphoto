<script lang="ts">
	import { onMount } from 'svelte';
	import Plus from '@lucide/svelte/icons/plus';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Star from '@lucide/svelte/icons/star';
	import { api } from '#lib/client.ts';
	import CardTitle from '#lib/components/CardTitle.svelte';
	import SearchField from '#lib/components/SearchField.svelte';
	import { STARRED, type Collection } from '#lib/collections.ts';

	let collections = $state<Collection[]>([]);
	let loaded = $state(false);
	let failed = $state<string | null>(null);
	let dialog: HTMLDialogElement;
	let newName = $state('');
	let createFailed = $state<string | null>(null);
	let creating = $state(false);
	async function load() {
		collections = (await api<{ collections: Collection[] }>('/api/collections')).collections;
		loaded = true;
	}
	onMount(() => load().catch((e) => (failed = e.message)));

	/** Run a change, then show the list as it now is. */
	async function change(request: () => Promise<unknown>) {
		failed = null;
		try {
			await request();
		} catch (e) {
			failed = (e as Error).message;
		}
		await load();
	}

	/** Create the collection named in the dialog; a failure is shown there and the dialog stays open. */
	async function create(e: SubmitEvent) {
		e.preventDefault();
		const name = newName.trim();
		if (!name || creating) return;
		if (collections.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
			createFailed = `There is already a collection called "${name}"`;
			return;
		}
		creating = true;
		createFailed = null;
		try {
			await api('/api/collections', { name });
			dialog.close();
			await load();
		} catch (e) {
			createFailed = (e as Error).message;
		} finally {
			creating = false;
		}
	}

	function closed() {
		newName = '';
		createFailed = null;
	}

	function rename(c: Collection, name: string) {
		if (name) void change(() => api(`/api/collections/${c.id}`, { name }));
	}
</script>

<div class="collections">
<SearchField />
<div class="page-head">
	<div>
		<h1>Collections</h1>
		<p>Sets of photos you’ve gathered. Find similar suggests more that might belong.</p>
	</div>
	<button class="btn primary new" type="button" onclick={() => dialog.showModal()}><Plus size={16} strokeWidth={2.2} aria-hidden="true" />New collection</button>
</div>

<!-- A click on the backdrop lands on the dialog itself, since the form fills it. -->
<dialog bind:this={dialog} onclose={closed} onclick={(e) => e.target === dialog && dialog.close()} aria-labelledby="new-title">
	<form onsubmit={create}>
		<h2 id="new-title">New collection</h2>
		<!-- svelte-ignore a11y_autofocus -->
		<input type="text" placeholder="Name" aria-label="Name" autocomplete="off" maxlength="100" autofocus bind:value={newName} oninput={() => (createFailed = null)} />
		{#if createFailed}<p class="error">{createFailed}</p>{/if}
		<div class="actions">
			<button class="btn" type="button" onclick={() => dialog.close()}>Cancel</button>
			<button class="btn primary" type="submit" disabled={!newName.trim() || creating}>Create</button>
		</div>
	</form>
</dialog>
{#if failed}<p class="error">{failed}</p>{/if}

{#if loaded}
	<ul class="cards">
		{#each collections as c (c.id)}
			{@const covers = c.covers ?? []}
			<li class="card">
				<!-- The newest photo large, over a strip of the ones before it. -->
				<a class="covers" href="/?collection={c.id}" aria-label="Photos in {c.name}" style:--strip={Math.max(covers.length - 1, 1)}>
					{#each covers as id (id)}
						<img src="/api/photos/{id}/thumb" alt="" loading="lazy" />
					{/each}
				</a>
				<div class="body">
					{#if c.id === STARRED}
						<CardTitle name={c.name} href="/?collection={c.id}">
							{#snippet icon()}<span class="star"><Star size={17} strokeWidth={1.5} aria-hidden="true" /></span>{/snippet}
						</CardTitle>
					{:else}
						<CardTitle
							name={c.name}
							href="/?collection={c.id}"
							onrename={(name) => rename(c, name)}
							ondelete={() => change(() => api(`/api/collections/${c.id}`, undefined, 'DELETE'))}
							deleteHint="Delete this collection. Its photos stay in Everyphoto."
						/>
					{/if}
					<div class="foot">
						<span class="muted">{c.count.toLocaleString()} {c.count === 1 ? 'photo' : 'photos'}</span>
						{#if c.count > 0}
							<a class="similar" href="/collections/{c.id}/similar" title="Photos outside this collection that look like the ones in it"><Sparkles size={15} strokeWidth={1.75} aria-hidden="true" />Find similar</a>
						{/if}
					</div>
				</div>
			</li>
		{/each}
		<li>
			<button class="tile" type="button" onclick={() => dialog.showModal()}>
				<span class="plus"><Plus size={20} strokeWidth={2} aria-hidden="true" /></span>
				<strong>New collection</strong>
				<span>Start with a few photos, then find more like them.</span>
			</button>
		</li>
	</ul>
{/if}
</div>

<style>
	.collections { display: flex; flex-direction: column; gap: 24px; }
	.collections > .error { margin: 0; }
	.new { min-height: 44px; }
	dialog { width: min(400px, calc(100vw - 32px)); padding: 0; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); color: var(--fg); box-shadow: var(--shadow-menu); }
	dialog::backdrop { background: rgb(0 0 0 / 0.5); }
	dialog form { display: grid; gap: 12px; padding: 20px; }
	dialog h2 { margin: 0; text-transform: none; }
	dialog .error { margin: 0; font-size: 13px; }
	.actions { display: flex; justify-content: flex-end; gap: 8px; }
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr)); gap: 20px; }
	.cards > li { display: flex; }
	.card { flex-direction: column; flex: 1; min-width: 0; padding: 8px; background: var(--surface); border: 1px solid var(--line); border-radius: 16px; }
	.covers { display: grid; grid-template-columns: repeat(var(--strip), minmax(0, 1fr)); grid-template-rows: 150px 72px; gap: 3px; border-radius: 10px; overflow: hidden; background: var(--placeholder); }
	.covers img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: cover; }
	.covers img:first-child { grid-column: 1 / -1; }
	/* The only photo has the strip's room as well. */
	.covers img:only-child { grid-row: 1 / -1; }
	.covers:hover img { opacity: 0.92; }
	.body { display: flex; flex-direction: column; gap: 2px; padding: 12px 8px 6px; }
	.star { display: flex; color: var(--star-line); }
	.star :global(svg) { fill: var(--star); }
	.foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13.5px; }
	.similar { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; text-decoration: none; white-space: nowrap; }
	.tile {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 200px;
		padding: 16px;
		border: 1.5px dashed var(--dash);
		border-radius: 16px;
		background: none;
		color: var(--muted);
		font-size: 13.5px;
		cursor: pointer;
	}
	.tile:hover { border-color: var(--accent); background: var(--surface); }
	.tile .plus { display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; border-radius: 50%; background: var(--accent-soft); color: var(--accent); }
	.tile strong { font-family: var(--display); font-size: 17px; font-weight: 600; color: var(--fg); }
	.tile span:last-child { max-width: 180px; }
	.error { color: var(--danger); }
</style>
