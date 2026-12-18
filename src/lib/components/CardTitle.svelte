<script lang="ts">
	import type { Snippet } from 'svelte';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Dropdown from '#lib/components/Dropdown.svelte';

	// The title of a card: its name as a link, and a menu beside it for renaming and deleting.
	// Rename swaps the name for a text box until Enter or a click elsewhere; Escape leaves it as it was.
	let {
		name,
		href,
		icon,
		rename = 'Rename',
		value = name,
		placeholder,
		list,
		onrename,
		reset,
		onreset,
		actions = [],
		ondelete,
		deleteHint
	}: {
		name: string;
		href: string;
		/** Drawn before the name. */
		icon?: Snippet;
		/** What the menu calls renaming. */
		rename?: string;
		/** What the text box starts with, when that isn't the name. */
		value?: string;
		placeholder?: string;
		/** The id of a datalist of suggestions. */
		list?: string;
		/** Called with the trimmed text when it isn't what the box started with. Without it there is no menu. */
		onrename?: (name: string) => void;
		/** A menu item that undoes a rename, and what it does. */
		reset?: string;
		onreset?: () => void;
		/** More menu items, after those. */
		actions?: { label: string; hint?: string; run: () => void }[];
		/** Deleting asks for a second click in the menu. */
		ondelete?: () => void;
		deleteHint?: string;
	} = $props();

	let editing = $state(false);
	let confirming = $state(false);

	function start(input: HTMLInputElement) {
		input.focus();
		input.select();
	}

	function finish(input: HTMLInputElement, keep: boolean) {
		if (!editing) return;
		editing = false;
		const next = input.value.trim();
		if (keep && next !== value) onrename?.(next);
	}

	function onKey(e: KeyboardEvent & { currentTarget: HTMLInputElement }) {
		if (e.key === 'Enter') finish(e.currentTarget, true);
		else if (e.key === 'Escape') {
			finish(e.currentTarget, false);
			e.preventDefault();
		}
	}

	const focus = (node: HTMLElement) => node.focus();
</script>

<div class="title">
	{#if editing}
		<input type="text" aria-label="Name" maxlength="100" {value} {placeholder} {list} autocomplete="off" use:start onkeydown={onKey} onblur={(e) => finish(e.currentTarget, true)} />
	{:else}
		<a class="name" {href} title={name}>{@render icon?.()}<span class="text">{name}</span></a>
		{#if onrename}
			<Dropdown ariaLabel="Actions for {name}" chevron={false} quiet onclose={() => (confirming = false)}>
				{#snippet label()}<Ellipsis size={18} strokeWidth={1.75} aria-hidden="true" />{/snippet}
				{#snippet children(close)}
					<div class="menu">
						<button type="button" onclick={() => (close(), (editing = true))}>{rename}</button>
						{#if reset && onreset}
							<button type="button" onclick={() => (close(), onreset())}>{reset}</button>
						{/if}
						{#each actions as action (action.label)}
							<button type="button" title={action.hint} onclick={() => (close(), action.run())}>{action.label}</button>
						{/each}
						{#if ondelete}
							{#if confirming}
								<button class="danger" type="button" use:focus onclick={() => (close(), ondelete())}>Confirm delete</button>
							{:else}
								<button type="button" title={deleteHint} onclick={() => (confirming = true)}>Delete…</button>
							{/if}
						{/if}
					</div>
				{/snippet}
			</Dropdown>
		{/if}
	{/if}
</div>

<style>
	.title { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-height: 32px; min-width: 0; }
	.name { display: flex; align-items: center; gap: 6px; min-width: 0; color: inherit; font-family: var(--display); font-size: 18px; font-weight: 600; letter-spacing: -0.01em; line-height: 1.3; text-decoration: none; }
	.name .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.name:hover .text { text-decoration: underline; }
	.title input { flex: 1; padding: 4px 8px; font-size: 17px; }
	.menu { display: flex; flex-direction: column; gap: 2px; min-width: 150px; }
	.menu button { min-height: 36px; border: 0; background: none; padding: 0 10px; border-radius: 8px; font-size: 14.5px; text-align: left; white-space: nowrap; cursor: pointer; }
	.menu button:hover, .menu button:focus-visible { background: var(--hover); }
	.menu .danger { color: var(--danger); font-weight: 600; }
</style>
