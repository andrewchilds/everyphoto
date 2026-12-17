<script lang="ts">
	import { api } from '#lib/client.ts';
	import type { NamedPlace } from '#lib/trips.ts';

	// A box for choosing a place by name: it shows the place chosen, and typing in it lists the
	// towns, regions and countries that start that way. Emptied, it chooses none.
	let {
		place,
		onpick,
		label,
		placeholder = 'Town, region or country'
	}: {
		place: NamedPlace | null;
		onpick: (place: NamedPlace | null) => void;
		/** What the place is for, for screen readers. */
		label: string;
		placeholder?: string;
	} = $props();

	let input: HTMLInputElement;
	let editing = $state(false);
	let typed = $state('');
	let found = $state<NamedPlace[]>([]);
	let active = $state(0);
	// The list is laid out against the window, so that a scrolling dialog doesn't cut it off.
	let box = $state({ left: 0, top: 0, width: 0 });
	let asked = 0;

	async function search(q: string) {
		const mine = ++asked;
		const { places } = await api<{ places: NamedPlace[] }>(`/api/places?q=${encodeURIComponent(q)}`).catch(() => ({ places: [] }));
		if (mine !== asked) return;
		found = places;
		active = 0;
	}

	function start() {
		editing = true;
		typed = place?.name ?? '';
		const r = input.getBoundingClientRect();
		box = { left: r.left, top: r.bottom + 2, width: r.width };
		// The other places of the same name come up first, for when the wrong one was found.
		if (typed) void search(typed);
		// Typing replaces the name. The click that brought the focus would drop the selection again.
		input.value = typed;
		input.select();
		input.addEventListener('mouseup', (e) => e.preventDefault(), { once: true });
	}

	function stop() {
		editing = false;
		found = [];
		asked++;
	}

	function pick(p: NamedPlace | null) {
		stop();
		onpick(p);
		input.blur();
	}

	function onInput() {
		typed = input.value;
		if (typed.trim().length >= 2) void search(typed);
		else {
			found = [];
			asked++;
		}
	}

	function onBlur() {
		if (!editing) return;
		// Left empty, the place is taken away; left with anything else, it stays as it was.
		if (!typed.trim() && place) pick(null);
		else stop();
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			if (!found.length) return;
			e.preventDefault();
			active = (active + (e.key === 'ArrowDown' ? 1 : found.length - 1)) % found.length;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (found[active]) pick(found[active]);
			else if (!typed.trim()) pick(null);
		} else if (e.key === 'Escape' && editing) {
			// Not the dialog's to close.
			e.preventDefault();
			e.stopPropagation();
			stop();
			input.blur();
		}
	}
</script>

<span class="place">
	<input
		bind:this={input}
		type="text"
		role="combobox"
		aria-label={label}
		aria-expanded={editing && found.length > 0}
		aria-controls="place-options"
		aria-autocomplete="list"
		autocomplete="off"
		spellcheck="false"
		{placeholder}
		value={editing ? typed : (place?.label ?? '')}
		onfocus={start}
		oninput={onInput}
		onblur={onBlur}
		onkeydown={onKey}
	/>
	{#if editing && found.length}
		<ul id="place-options" role="listbox" style:left="{box.left}px" style:top="{box.top}px" style:min-width="{box.width}px">
			{#each found as p, i (p.label)}
				<!-- mousedown, so that the box doesn't lose focus and close the list before the click lands -->
				<li role="option" aria-selected={i === active} onmousedown={(e) => (e.preventDefault(), pick(p))} onmouseenter={() => (active = i)}>
					{p.label}
				</li>
			{/each}
		</ul>
	{/if}
</span>

<style>
	.place { display: block; min-width: 0; }
	input { width: 100%; box-sizing: border-box; text-overflow: ellipsis; }
	ul {
		position: fixed;
		z-index: 10;
		margin: 0;
		padding: 4px;
		max-width: 420px;
		list-style: none;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 6px 24px rgb(0 0 0 / 0.18);
	}
	li { padding: 6px 8px; border-radius: 5px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
	li[aria-selected='true'] { background: var(--hover); }
</style>
