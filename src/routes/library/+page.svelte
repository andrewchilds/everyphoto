<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import { control, indexing } from '#lib/status.svelte.ts';

	type Root = { id: number; path: string; scanned_at: string | null; photos: number; offline: number };

	let roots = $state<Root[]>([]);
	let dataDir = $state('~/Library/Application Support/everyphoto');
	let path = $state('');
	let failed = $state<string | null>(null);
	let confirming = $state<number | null>(null);
	let s = $derived(indexing.status);

	type Dropbox = { folder: string | null; appKey: string; connected: boolean };
	let dropbox = $state<Dropbox | null>(null);
	let appKey = $state('');
	let approveUrl = $state<string | null>(null);
	/** Dropbox shows a code to paste, instead of coming back here by itself. */
	let paste = $state(false);
	let code = $state('');
	let dropboxFailed = $state<string | null>(null);

	let indexBytes = $state<number | null>(null);

	async function loadStorage() {
		indexBytes = (await api<{ bytes: number }>('/api/storage')).bytes;
	}

	/** A size in the decimal units Finder uses. */
	function size(bytes: number) {
		if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB`;
		if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
		return `${Math.round(bytes / 1e3)} KB`;
	}

	async function load() {
		({ roots, dataDir } = await api<{ roots: Root[]; dataDir: string }>('/api/roots'));
		dropbox = await api<Dropbox>('/api/dropbox');
		if (!appKey) appKey = dropbox.appKey;
		if (dropbox.connected) approveUrl = null;
	}

	/** With Everyphoto's own app key, or the one in the form when it is that being sent. */
	async function startDropbox(e?: SubmitEvent) {
		e?.preventDefault();
		dropboxFailed = null;
		try {
			const body = e ? { appKey } : { connect: true };
			({ url: approveUrl, paste } = await api<{ url: string; paste: boolean }>('/api/dropbox', body));
			window.open(approveUrl, '_blank', 'noopener');
		} catch (err) {
			dropboxFailed = (err as Error).message;
		}
	}

	async function finishDropbox(e: SubmitEvent) {
		e.preventDefault();
		dropboxFailed = null;
		try {
			dropbox = await api<Dropbox>('/api/dropbox', { code });
			approveUrl = null;
			code = '';
		} catch (err) {
			dropboxFailed = (err as Error).message;
		}
	}

	async function disconnectDropbox() {
		dropbox = await api<Dropbox>('/api/dropbox', undefined, 'DELETE');
	}
	onMount(() => {
		void load();
		void loadStorage();
		const t = setInterval(load, 5000);
		const u = setInterval(loadStorage, 60_000);
		// Coming back from approving on the Dropbox page.
		window.addEventListener('focus', load);
		return () => {
			window.removeEventListener('focus', load);
			clearInterval(t);
			clearInterval(u);
		};
	});

	async function add(e: SubmitEvent) {
		e.preventDefault();
		failed = null;
		try {
			await api('/api/roots', { path });
			path = '';
			await load();
		} catch (err) {
			failed = (err as Error).message;
		}
	}

	async function choose() {
		const res = await api<{ path: string | null }>('/api/roots/choose', {});
		if (res.path) path = res.path;
	}

	async function remove(id: number) {
		await api(`/api/roots/${id}`, undefined, 'DELETE');
		confirming = null;
		await load();
	}
</script>

<h1>Library</h1>

<section>
	<h2>Folders</h2>
	<p class="muted">
		Folders are scanned recursively and only ever read, unless you delete a photo's file yourself. Thumbnails, tags and the database live in
		<code>{dataDir}</code>{#if indexBytes != null}, which takes {size(indexBytes)} on disk{/if}.
	</p>
	{#if roots.length}
		<ul class="roots">
			{#each roots as root (root.id)}
				<li>
					<div>
						<div class="path">{root.path}</div>
						<div class="muted small">
							{root.photos.toLocaleString()} photos found{#if root.offline}, {root.offline.toLocaleString()} online-only and not yet analyzed{/if}
						</div>
					</div>
					{#if confirming === root.id}
						<span class="confirm">
							Remove from index?
							<button class="btn danger" type="button" onclick={() => remove(root.id)}>Remove</button>
							<button class="btn" type="button" onclick={() => (confirming = null)}>Cancel</button>
						</span>
					{:else}
						<button class="btn" type="button" onclick={() => (confirming = root.id)}>Remove</button>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
	<form onsubmit={add}>
		<input type="text" placeholder="~/Dropbox/Camera Uploads" aria-label="Folder path" bind:value={path} />
		<button class="btn" type="button" onclick={choose}>Choose…</button>
		<button class="btn primary" type="submit" disabled={!path.trim()}>Add folder</button>
	</form>
	{#if failed}<p class="error">{failed}</p>{/if}
</section>

{#if dropbox?.folder}
	<section>
		<h2>Dropbox</h2>
		{#if dropbox.connected}
			<p class="muted">
				Connected. Online-only photos in <code>{dropbox.folder}</code> are fetched from Dropbox one at a time,
				analyzed and discarded, after the photos that are on this Mac. The files in the folder stay online-only.
			</p>
			<button class="btn" type="button" onclick={disconnectDropbox}>Disconnect</button>
		{:else}
			<p class="muted">
				Connect Dropbox to index online-only photos in <code>{dropbox.folder}</code> without downloading them
				into the folder: each original is fetched to Everyphoto's own folder, analyzed and discarded. Everyphoto
				asks to read files only.
			</p>
			<button class="btn primary" type="button" onclick={() => startDropbox()}>Connect Dropbox…</button>
			{#if approveUrl && paste}
				<p class="muted small note">
					Approve Everyphoto on the <a href={approveUrl} target="_blank" rel="noopener">Dropbox page</a> that
					opened, then paste the code it shows.
				</p>
				<form onsubmit={finishDropbox}>
					<input type="text" placeholder="Code from Dropbox" aria-label="Code from Dropbox" bind:value={code} />
					<button class="btn primary" type="submit" disabled={!code.trim()}>Finish</button>
				</form>
			{:else if approveUrl}
				<p class="muted small note">
					Approve Everyphoto on the <a href={approveUrl} target="_blank" rel="noopener">Dropbox page</a> that
					opened in your browser. This page shows it once Dropbox is connected.
				</p>
			{/if}
			<details>
				<summary>Use your own app key</summary>
				<p class="muted small note">
					At <code>dropbox.com/developers/apps</code>, create an app with scoped access to your full Dropbox,
					tick <code>files.content.read</code> under Permissions and submit, then paste the app key from
					Settings here. Dropbox shows a code to paste when you approve it.
				</p>
				<form onsubmit={startDropbox}>
					<input type="text" placeholder="App key" aria-label="Dropbox app key" bind:value={appKey} />
					<button class="btn" type="submit" disabled={!appKey.trim()}>Connect…</button>
				</form>
			</details>
		{/if}
		{#if dropboxFailed}<p class="error">{dropboxFailed}</p>{/if}
	</section>
{/if}

{#if s}
	<section>
		<h2>Indexing</h2>
		{#if !s.helperAvailable}
			<p class="error">The Vision helper is not built. Run <code>pnpm build:helper</code>.</p>
		{/if}
		{#if !s.faceModelAvailable}
			<p class="error">The face model is missing, so people are not recognized. Run <code>pnpm fetch:model</code>, then re-add the folder.</p>
		{/if}
		<dl>
			<div><dt>Analyzed</dt><dd>{s.counts.done.toLocaleString()}</dd></div>
			{#if s.counts.doneOnlineOnly > 0}
				<div><dt>…of which online-only</dt><dd>{s.counts.doneOnlineOnly.toLocaleString()}</dd></div>
			{/if}
			<div><dt>Waiting</dt><dd>{s.counts.pending.toLocaleString()}</dd></div>
			<div><dt>Not downloaded</dt><dd>{s.counts.offline.toLocaleString()}</dd></div>
			<div><dt>Failed</dt><dd>{s.counts.error.toLocaleString()}</dd></div>
			{#if s.counts.removed > 0}
				<div><dt>Removed by you</dt><dd>{s.counts.removed.toLocaleString()}</dd></div>
			{/if}
		</dl>
		<p class="muted small">
			{#if s.paused}
				Paused.
			{:else if s.counts.pending > 0 || (dropbox?.connected && s.counts.offline > 0 && s.current)}
				Working{s.current ? ` on ${s.current}` : ''}{s.perMinute ? ` · about ${s.perMinute} photos/min` : ''}
			{:else if s.scanning}
				Scanning folders for new files.
			{:else}
				Idle. Folders are rescanned every 15 minutes.
			{/if}
		</p>
		{#if s.counts.offline > 0 && !dropbox?.connected}
			<p class="muted small note">
				Files that are not downloaded are cloud placeholders with no data on disk. They are analyzed
				automatically once they are downloaded (in Dropbox: right-click the folder → Make available offline).
				After that they can be made online-only again and stay in Everyphoto.{#if dropbox?.folder} Or connect Dropbox
					above to index them without downloading them.{/if}
			</p>
		{/if}
		<div class="controls">
			<button class="btn" type="button" onclick={() => control({ paused: !s.paused })}>{s.paused ? 'Resume' : 'Pause'}</button>
			<label>
				Speed
				<select value={s.mode} onchange={(e) => control({ mode: e.currentTarget.value })}>
					<option value="gentle">Gentle (background priority)</option>
					<option value="balanced">Balanced</option>
					<option value="fast">Fast</option>
				</select>
			</label>
			<button class="btn" type="button" disabled={s.scanning} onclick={() => control({ rescan: true })}>Rescan now</button>
			{#if s.counts.error > 0}
				<button class="btn" type="button" onclick={() => control({ retry: true })}>Retry failed</button>
			{/if}
			{#if s.counts.removed > 0}
				<button class="btn" type="button" title="Analyze the photos you removed again and show them" onclick={() => control({ restore: true })}>Restore removed</button>
			{/if}
		</div>
		{#if s.lastError}<p class="error">{s.lastError}</p>{/if}
	</section>
{/if}

<style>
	section { max-width: 760px; margin-bottom: 32px; }
	.roots { list-style: none; padding: 0; margin: 0 0 12px; display: grid; gap: 8px; }
	.roots li {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		padding: 10px 12px;
	}
	.path { overflow-wrap: anywhere; }
	.small { font-size: 13px; }
	.confirm { display: flex; gap: 8px; align-items: center; }
	form { display: flex; gap: 8px; flex-wrap: wrap; }
	form input { flex: 1 1 280px; }
	.danger { border-color: var(--danger); color: var(--danger); }
	.error { color: var(--danger); }
	dl { display: flex; gap: 12px; flex-wrap: wrap; margin: 0 0 8px; }
	dl div { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 10px 14px; min-width: 110px; }
	dt { color: var(--muted); font-size: 13px; }
	dd { margin: 0; font-size: 22px; font-variant-numeric: tabular-nums; }
	.note { max-width: 70ch; }
	details { margin-top: 14px; }
	summary { cursor: pointer; color: var(--muted); font-size: 13px; width: fit-content; }
	.controls { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-top: 12px; }
	code { font-size: 13px; }
</style>
