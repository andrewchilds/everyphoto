<script lang="ts">
	import { onMount } from 'svelte';
	import Star from '@lucide/svelte/icons/star';
	import { api } from '#lib/client.ts';
	import CardTitle from '#lib/components/CardTitle.svelte';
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

<div class="head">
	<h1>Collections</h1>
	<button class="btn" type="button" onclick={() => dialog.showModal()}>New collection</button>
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
			<li class="card">
				<a class="covers" href="/?collection={c.id}" aria-label="Photos in {c.name}">
					{#each c.covers ?? [] as id (id)}
						<img src="/api/photos/{id}/thumb" alt="" loading="lazy" />
					{/each}
				</a>
				{#if c.id === STARRED}
					<CardTitle name={c.name} href="/?collection={c.id}">
						{#snippet icon()}<span class="star"><Star size={16} aria-hidden="true" /></span>{/snippet}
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
						<a class="link similar" href="/collections/{c.id}/similar" title="Photos outside this collection that look like the ones in it">Find similar</a>
					{/if}
				</div>
			</li>
		{/each}
	</ul>
{/if}

<style>
	.head { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
	.head h1 { margin: 0; }
	dialog { width: min(400px, calc(100vw - 32px)); padding: 0; border: 1px solid var(--line); border-radius: 10px; background: var(--surface); color: var(--fg); }
	dialog::backdrop { background: rgb(0 0 0 / 0.5); }
	dialog form { display: grid; gap: 12px; padding: 16px; }
	dialog h2 { margin: 0; font-size: 17px; text-transform: none; }
	dialog .error { margin: 0; font-size: 13px; }
	.actions { display: flex; justify-content: flex-end; gap: 8px; }
	.primary { border-color: var(--accent); color: var(--accent); }
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 16px; }
	.card { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 10px; display: grid; gap: 8px; align-content: start; }
	.covers { display: grid; grid-template-columns: repeat(2, 1fr); gap: 3px; grid-auto-rows: minmax(0, 1fr); aspect-ratio: 3 / 2; border-radius: 4px; overflow: hidden; background: var(--hover); }
	.covers img { width: 100%; height: 100%; min-height: 0; object-fit: cover; display: block; }
	/* One or three covers: the first spans the full width. */
	.covers img:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
	.covers:hover img { opacity: 0.9; }
	.star { display: flex; color: var(--star); }
	.star :global(svg) { fill: currentColor; }
	.foot { display: flex; align-items: baseline; gap: 8px; font-size: 13px; }
	.link { color: var(--muted); }
	.link.similar { text-decoration: none; }
	.link.similar::before { content: '· '; }
	.link:hover { color: var(--fg); text-decoration: underline; }
	.error { color: var(--danger); }
</style>
