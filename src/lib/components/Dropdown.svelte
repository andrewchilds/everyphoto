<script lang="ts">
	import type { Snippet } from 'svelte';

	// A button that opens a panel below it. The panel's content is up to the caller; buttons
	// inside it can be walked with the arrow keys.
	let {
		label,
		children,
		active = false,
		chevron = true,
		quiet = false,
		dashed = false,
		ariaLabel,
		onclose
	}: {
		label: Snippet;
		children: Snippet<[close: () => void]>;
		/** Marks the button as holding a filter that is in effect. */
		active?: boolean;
		/** Set to false for an icon-only trigger. */
		chevron?: boolean;
		/** A trigger with no border or background until it is pointed at, for an icon beside a title. */
		quiet?: boolean;
		/** A small dashed pill, for adding to a row of chips. */
		dashed?: boolean;
		ariaLabel?: string;
		onclose?: () => void;
	} = $props();

	let open = $state(false);
	let alignRight = $state(false);
	let root = $state<HTMLElement>();
	let trigger = $state<HTMLButtonElement>();
	let panel = $state<HTMLElement>();

	function close() {
		if (!open) return;
		open = false;
		onclose?.();
	}

	// Open toward whichever side keeps the panel on screen.
	$effect(() => {
		if (!open || !trigger || !panel) return;
		const left = trigger.getBoundingClientRect().left;
		alignRight = left + panel.offsetWidth > document.documentElement.clientWidth - 8;
	});

	function items(): HTMLElement[] {
		return [...(panel?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape' && open) {
			close();
			trigger?.focus();
			e.stopPropagation();
			e.preventDefault();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			// Leave the arrow keys to date inputs and the like.
			if (e.target instanceof HTMLInputElement) return;
			e.preventDefault();
			if (!open) {
				open = true;
				// The panel is rendered on the next tick.
				requestAnimationFrame(() => (panel?.querySelector<HTMLElement>('[aria-current], [aria-pressed="true"]') ?? items()[0])?.focus());
				return;
			}
			const all = items();
			const at = all.indexOf(document.activeElement as HTMLElement);
			const step = e.key === 'ArrowDown' ? 1 : -1;
			all[at < 0 ? (step > 0 ? 0 : all.length - 1) : (at + step + all.length) % all.length]?.focus();
		}
	}

	function onFocusOut(e: FocusEvent) {
		// A null relatedTarget is a native picker or the window losing focus, not a move elsewhere.
		if (e.relatedTarget instanceof Node && !root?.contains(e.relatedTarget)) close();
	}

	function onDocPointer(e: PointerEvent) {
		if (open && e.target instanceof Node && !root?.contains(e.target)) close();
	}
</script>

<svelte:document onpointerdown={onDocPointer} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="dropdown" bind:this={root} onkeydown={onKey} onfocusout={onFocusOut}>
	<button
		class="btn trigger"
		class:active
		class:quiet
		class:dashed
		type="button"
		aria-haspopup="true"
		aria-expanded={open}
		aria-label={ariaLabel}
		bind:this={trigger}
		onclick={() => (open ? close() : (open = true))}
	>
		{@render label()}
		{#if chevron}
			<svg class="chevron" viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
				<path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" />
			</svg>
		{/if}
	</button>
	{#if open}
		<div class="panel" class:right={alignRight} bind:this={panel}>
			{@render children(close)}
		</div>
	{/if}
</div>

<style>
	.dropdown { position: relative; display: inline-flex; }
	.trigger { white-space: nowrap; }
	.trigger.active { border-color: var(--accent); }
	.trigger.quiet { width: 32px; min-height: 32px; padding: 0; border-color: transparent; border-radius: 10px; background: none; color: var(--muted); }
	.trigger.quiet:hover, .trigger.quiet[aria-expanded='true'] { background: var(--hover); color: var(--fg); }
	.trigger.dashed { gap: 4px; min-height: 30px; padding: 0 11px; border: 1px dashed var(--dash); border-radius: 999px; background: none; color: var(--muted); font-size: 13.5px; font-weight: 400; }
	.trigger.dashed:hover, .trigger.dashed[aria-expanded='true'] { background: var(--hover); color: var(--fg); }
	.chevron { flex: none; color: var(--muted); transition: transform 0.12s; }
	.trigger[aria-expanded='true'] .chevron { transform: rotate(180deg); }
	.panel {
		position: absolute;
		top: calc(100% + 6px);
		left: 0;
		z-index: 6;
		box-sizing: border-box;
		min-width: 100%;
		max-width: calc(100vw - 16px);
		padding: 6px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
		box-shadow: var(--shadow-menu);
		font-weight: 400;
	}
	.panel.right { left: auto; right: 0; }
</style>
