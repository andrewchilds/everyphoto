<script lang="ts">
	import { onMount } from 'svelte';
	import '@fontsource-variable/figtree';
	import '@fontsource-variable/bricolage-grotesque/opsz.css';
	import Briefcase from '@lucide/svelte/icons/briefcase';
	import Database from '@lucide/svelte/icons/database';
	import GalleryVerticalEnd from '@lucide/svelte/icons/gallery-vertical-end';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import Sun from '@lucide/svelte/icons/sun';
	import Tag from '@lucide/svelte/icons/tag';
	import User from '@lucide/svelte/icons/user';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';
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

	const groups = [
		{
			label: 'Browse',
			links: [
				{ href: '/today', label: 'Today', icon: Sun },
				{ href: '/', label: 'Photos', icon: LayoutGrid },
				{ href: '/map', label: 'Map', icon: MapPin }
			]
		},
		{
			label: 'Organize',
			links: [
				{ href: '/collections', label: 'Collections', icon: GalleryVerticalEnd },
				{ href: '/trips', label: 'Trips', icon: Briefcase },
				{ href: '/people', label: 'People', icon: User },
				{ href: '/tags', label: 'Tags', icon: Tag }
			]
		}
	];
	// A page under one of the links, like a collection's Find similar, keeps that link lit.
	const current = (href: string) => (href === '/' ? page.url.pathname === '/' || page.url.pathname.startsWith('/similar') : page.url.pathname.startsWith(href));

	// In a narrow window the sidebar is a bar across the top, in sync with the media query below.
	const NARROW = '(max-width: 760px)';
	let narrow = $state(matchMedia(NARROW).matches);
	onMount(() => {
		const query = matchMedia(NARROW);
		const update = () => (narrow = query.matches);
		query.addEventListener('change', update);
		return () => query.removeEventListener('change', update);
	});
	let navHeight = $state(0);
	let navWidth = $state(0);

	let s = $derived(indexing.status);
	let total = $derived(s ? s.counts.pending + s.counts.done + s.counts.error : 0);
</script>

<svelte:head><title>Everyphoto</title><link rel="icon" type="image/svg+xml" href={favicon} /></svelte:head>

<!-- Pages with their own sticky or fixed bars keep clear of the navigation with --header-h and --sidebar-w. -->
<div class="app" style="--header-h: {narrow ? navHeight : 0}px; --sidebar-w: {narrow ? 0 : navWidth}px">
	<nav aria-label="Main" bind:offsetHeight={navHeight} bind:offsetWidth={navWidth}>
		<a class="brand" href="/">
			<span class="logo">
				<!-- Three photos thrown in a pile; app/icon.swift draws the same ones for the app icon. -->
				<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24">
					<g transform="translate(10.4 8.6) rotate(-13)">
						<rect x="-7" y="-5.25" width="14" height="10.5" rx="0.9" fill="#FFFFFF" stroke="var(--accent)" stroke-width="0.6" />
						<rect x="-5.9" y="-4.15" width="11.8" height="8.3" rx="0.3" fill="#7FB3A0" />
					</g>
					<g transform="translate(15.2 12.2) rotate(12)">
						<rect x="-5.25" y="-7" width="10.5" height="14" rx="0.9" fill="#FFFFFF" stroke="var(--accent)" stroke-width="0.6" />
						<rect x="-4.15" y="-5.9" width="8.3" height="11.8" rx="0.3" fill="#A9D0C2" />
					</g>
					<g transform="translate(10.6 15.6) rotate(-4)">
						<rect x="-7" y="-5.25" width="14" height="10.5" rx="0.9" fill="#FFFFFF" stroke="var(--accent)" stroke-width="0.6" />
						<rect x="-5.9" y="-4.15" width="11.8" height="8.3" rx="0.3" fill="#2F8F74" />
					</g>
				</svg>
			</span>
			Everyphoto
		</a>
		{#each groups as group (group.label)}
			<div class="group">
				<div class="label">{group.label}</div>
				{#each group.links as link (link.href)}
					<a class="item" href={link.href} aria-current={current(link.href) ? 'page' : undefined}>
						<link.icon size={18} strokeWidth={1.75} aria-hidden="true" />{link.label}
					</a>
				{/each}
			</div>
		{/each}
		<div class="group library">
			<!-- The count is part of the link, so the background it has while its page is open takes both lines in. -->
			<a class="item tall" href="/library" aria-current={current('/library') ? 'page' : undefined}>
				<Database size={18} strokeWidth={1.75} aria-hidden="true" />
				<span class="text">
					Library
					{#if s}
						<span class="status">
							{#if s.counts.pending > 0}
								<span class="dot" class:active={!s.paused}></span>
								{s.paused ? 'Paused' : 'Indexing'} · {s.counts.done.toLocaleString()} / {total.toLocaleString()}
							{:else if s.scanning}
								<span class="dot active"></span> Scanning folders
							{:else}
								{s.counts.done.toLocaleString()} photos indexed
							{/if}
						</span>
					{/if}
				</span>
			</a>
		</div>
	</nav>

	<main>{@render children()}</main>
</div>

<style>
	:global(:root) {
		color-scheme: light dark;
		--font: 'Figtree Variable', system-ui, -apple-system, sans-serif;
		--display: 'Bricolage Grotesque Variable', 'Figtree Variable', system-ui, sans-serif;
		--bg: #f5f6f2;
		--surface: #ffffff;
		--sidebar: #ecefe8;
		--fg: #1b211e;
		--muted: #56615b;
		--line: #dde2da;
		--line-strong: #c9d1c7;
		--dash: #a9b4a9;
		--hover: #ecefe8;
		--placeholder: #e6e9e2;
		--segment: #e3e7df;
		--segment-on: #ffffff;
		--track: #fbfcfa;
		--track-line: #e9ece5;
		--accent: #1d6b57;
		--accent-hover: #134b3d;
		--accent-soft: #dcece5;
		--accent-soft-fg: #144a3d;
		--on-accent: #ffffff;
		--person: #c2477b;
		--theme: #2f8f6b;
		--object: #4a6fd6;
		--text-tag: #b7791f;
		--danger: #b3372f;
		--star: #f2b91e;
		--star-line: #b27d00;
		--trip: #7a58c4;
		--shadow: 0 1px 2px rgb(27 33 30 / 0.1);
		--shadow-menu: 0 10px 30px rgb(27 33 30 / 0.16);
	}
	/* The design is light only; these are the same roles in the dark. */
	@media (prefers-color-scheme: dark) {
		:global(:root) {
			--bg: #141816;
			--surface: #1d2220;
			--sidebar: #181d1a;
			--fg: #e6eae6;
			--muted: #9da8a1;
			--line: #2f3733;
			--line-strong: #3c4640;
			--dash: #55615a;
			--hover: #262d29;
			--placeholder: #262c29;
			--segment: #262d29;
			--segment-on: #3a433e;
			--track: #1a1f1c;
			--track-line: #262d29;
			--accent: #5fbfa3;
			--accent-hover: #7dd3b8;
			--accent-soft: #1f3b33;
			--accent-soft-fg: #a9ddcb;
			--on-accent: #0e1f1a;
			--person: #e07aa6;
			--theme: #5fc19b;
			--object: #86a8ff;
			--text-tag: #dba54a;
			--danger: #ef7a72;
			--star-line: #f2b91e;
			--trip: #b39df0;
			--shadow: 0 1px 2px rgb(0 0 0 / 0.4);
			--shadow-menu: 0 10px 30px rgb(0 0 0 / 0.5);
		}
	}
	:global(body) {
		margin: 0;
		background: var(--bg);
		color: var(--fg);
		font: 15px/1.35 var(--font);
	}
	:global(a) { color: var(--accent); }
	:global(a:hover) { color: var(--accent-hover); }
	:global(::placeholder) { color: var(--muted); opacity: 1; }
	:global(input, select, button) { font: inherit; color: inherit; }
	:global(input[type='text'], input[type='search'], input[type='date'], select) {
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 10px;
		padding: 8px 12px;
		min-width: 0;
	}
	:global(button.btn) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		box-sizing: border-box;
		min-height: 40px;
		padding: 0 14px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
		font-size: 14px;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}
	:global(button.btn:hover) { background: var(--hover); }
	:global(button.btn:disabled) { opacity: 0.5; cursor: default; }
	:global(button.btn.primary) { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
	:global(button.btn.primary:hover:not(:disabled)) { background: var(--accent-hover); border-color: var(--accent-hover); }
	/* A choice between a few views: the one in effect is raised. */
	:global(.segments) { display: inline-flex; gap: 2px; padding: 3px; background: var(--segment); border-radius: 12px; }
	:global(.segments button) {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 38px;
		padding: 0 16px;
		border: 0;
		border-radius: 9px;
		background: none;
		font-size: 14px;
		font-weight: 500;
		cursor: pointer;
	}
	:global(.segments button[aria-pressed='true']) { background: var(--segment-on); box-shadow: var(--shadow); font-weight: 600; }
	:global(.segments button:disabled) { color: var(--muted); opacity: 0.55; cursor: default; }
	:global(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 1px; }
	:global(h1) { font-family: var(--display); font-size: 32px; line-height: 1.15; font-weight: 600; letter-spacing: -0.02em; margin: 0 0 16px; }
	:global(h2) { font-family: var(--display); font-size: 18px; line-height: 1.3; font-weight: 600; letter-spacing: -0.01em; margin: 28px 0 10px; text-transform: capitalize; }
	:global(.muted) { color: var(--muted); }
	/* A page's title, the line under it and what goes beside them. */
	:global(.page-head) { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 16px; }
	:global(.page-head h1) { margin: 0; }
	:global(.page-head p) { margin: 6px 0 0; color: var(--muted); }

	.app { display: flex; align-items: flex-start; min-height: 100vh; }
	nav {
		position: sticky;
		top: 0;
		z-index: 5;
		flex: none;
		display: flex;
		flex-direction: column;
		gap: 22px;
		box-sizing: border-box;
		width: 232px;
		height: 100vh;
		overflow-y: auto;
		padding: 22px 12px 16px;
		background: var(--sidebar);
		border-right: 1px solid var(--line);
	}
	.brand {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 10px;
		color: inherit;
		text-decoration: none;
		font-family: var(--display);
		font-size: 19px;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.logo { display: flex; align-items: center; justify-content: center; width: 32px; height: 32px; border-radius: 10px; background: var(--accent); }
	.group { display: flex; flex-direction: column; gap: 2px; }
	.label { padding: 0 12px 4px; font-size: 12px; font-weight: 600; color: var(--muted); letter-spacing: 0.05em; text-transform: uppercase; }
	.item {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 40px;
		padding: 0 12px;
		border-radius: 10px;
		color: var(--fg);
		text-decoration: none;
		font-size: 14.5px;
		font-weight: 500;
	}
	.item :global(svg) { flex: none; color: var(--muted); }
	.item:hover { background: rgb(127 127 127 / 0.1); color: var(--fg); }
	.item[aria-current='page'] { background: var(--segment-on); box-shadow: var(--shadow); font-weight: 600; }
	.item[aria-current='page'] :global(svg) { color: var(--accent); }
	.library { margin-top: auto; padding-top: 12px; border-top: 1px solid var(--line); }
	.item.tall { align-items: flex-start; padding-block: 9px; }
	.item.tall :global(svg) { margin-top: 1px; }
	.text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
	.status { display: flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12.5px; font-weight: 400; font-variant-numeric: tabular-nums; }
	.dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
	.dot.active { background: var(--accent); }
	/* A page with a bar of its own across the top undoes this padding with the same variables. */
	main { --main-pad-top: 24px; --main-pad-x: 32px; flex: 1; min-width: 0; box-sizing: border-box; padding: var(--main-pad-top) var(--main-pad-x) 32px; }

	/* NARROW in the script. */
	@media (max-width: 760px) {
		.app { display: block; }
		nav {
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
			gap: 4px 8px;
			width: auto;
			height: auto;
			padding: 8px 12px;
			border-right: 0;
			border-bottom: 1px solid var(--line);
		}
		.brand { padding: 0 6px 0 0; }
		.group { flex-direction: row; flex-wrap: wrap; }
		.label, .status { display: none; }
		.item, .item.tall { min-height: 34px; padding: 0 10px; align-items: center; }
		.item.tall :global(svg) { margin-top: 0; }
		.library { margin: 0; padding: 0; border: 0; }
		main { --main-pad-top: 16px; --main-pad-x: 16px; }
	}
</style>
