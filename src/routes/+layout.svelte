<script lang="ts">
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { indexing, startStatusPolling } from '#lib/status.svelte.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	onMount(startStatusPolling);

	// Carry view settings over from when the app was called Photomap.
	try {
		for (const name of ['tileSize', 'groupBy', 'mapView']) {
			const old = localStorage.getItem(`photomap.${name}`);
			if (old === null) continue;
			if (localStorage.getItem(`everyphoto.${name}`) === null) localStorage.setItem(`everyphoto.${name}`, old);
			localStorage.removeItem(`photomap.${name}`);
		}
	} catch {
		// storage unavailable
	}

	const links = [
		{ href: '/for-you', label: 'For You' },
		{ href: '/', label: 'Photos' },
		{ href: '/collections', label: 'Collections' },
		{ href: '/trips', label: 'Trips' },
		{ href: '/tags', label: 'Tags' },
		{ href: '/map', label: 'Map' },
		{ href: '/people', label: 'People' },
		{ href: '/library', label: 'Library' }
	];
	let headerHeight = $state(0);
	let s = $derived(indexing.status);
	let total = $derived(s ? s.counts.pending + s.counts.done + s.counts.error : 0);
</script>

<svelte:head><title>Everyphoto</title></svelte:head>

<header bind:offsetHeight={headerHeight}>
	<a class="brand" href="/">Everyphoto</a>
	<nav>
		{#each links as link}
			<a href={link.href} aria-current={page.url.pathname === link.href ? 'page' : undefined}>{link.label}</a>
		{/each}
	</nav>
	{#if s}
		<a class="status" href="/library">
			{#if s.counts.pending > 0}
				<span class="dot" class:active={!s.paused}></span>
				{s.paused ? 'Paused' : 'Indexing'} · {s.counts.done.toLocaleString()} / {total.toLocaleString()}
			{:else if s.scanning}
				<span class="dot active"></span> Scanning folders
			{:else}
				{s.counts.done.toLocaleString()} photos indexed
			{/if}
		</a>
	{/if}
</header>

<!-- Pages with their own sticky bars offset them by --header-h. -->
<main style="--header-h: {headerHeight}px">{@render children()}</main>

<style>
	:global(:root) {
		color-scheme: light dark;
		--bg: #f6f6f4;
		--surface: #ffffff;
		--fg: #1c1d1f;
		--muted: #6b6f76;
		--line: #dedfdc;
		--hover: #eeeeea;
		--accent: #2f5fd0;
		--person: #c2477b;
		--theme: #2f8f6b;
		--object: #4a6fd6;
		--text-tag: #b7791f;
		--danger: #b3372f;
		--star: #d39a00;
		--trip: #7a58c4;
	}
	@media (prefers-color-scheme: dark) {
		:global(:root) {
			--bg: #151617;
			--surface: #1e2022;
			--fg: #e8e8e6;
			--muted: #9a9ea6;
			--line: #33363a;
			--hover: #2a2d30;
			--accent: #86a8ff;
			--person: #e07aa6;
			--theme: #5fc19b;
			--object: #86a8ff;
			--text-tag: #dba54a;
			--danger: #ef7a72;
			--star: #f0c040;
			--trip: #b39df0;
		}
	}
	:global(body) {
		margin: 0;
		background: var(--bg);
		color: var(--fg);
		font: 15px/1.45 -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif;
	}
	:global(input, select, button) { font: inherit; color: inherit; }
	:global(input[type='text'], input[type='search'], input[type='date'], select) {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 8px;
		min-width: 0;
	}
	:global(button.btn) {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 6px;
		padding: 6px 12px;
		cursor: pointer;
	}
	:global(button.btn:hover) { background: var(--hover); }
	:global(button.btn:disabled) { opacity: 0.5; cursor: default; }
	:global(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px; }
	:global(h1) { font-size: 26px; line-height: 1.2; font-weight: 650; letter-spacing: -0.01em; margin: 0 0 16px; }
	:global(h2) { font-size: 18px; line-height: 1.3; margin: 28px 0 10px; text-transform: capitalize; }
	:global(.muted) { color: var(--muted); }

	header {
		position: sticky;
		top: 0;
		z-index: 5;
		display: flex;
		align-items: center;
		gap: 20px;
		flex-wrap: wrap;
		padding: 10px 20px;
		background: var(--surface);
		border-bottom: 1px solid var(--line);
	}
	.brand { font-weight: 650; color: inherit; text-decoration: none; }
	nav { display: flex; gap: 4px; }
	nav a {
		color: var(--muted);
		text-decoration: none;
		padding: 4px 10px;
		border-radius: 6px;
	}
	nav a:hover { background: var(--hover); }
	nav a[aria-current='page'] { color: var(--fg); background: var(--hover); }
	.status {
		margin-left: auto;
		color: var(--muted);
		text-decoration: none;
		font-size: 14px;
		font-variant-numeric: tabular-nums;
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
	.dot.active { background: var(--theme); }
	main { padding: 20px; }
</style>
