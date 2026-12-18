<script lang="ts">
	import Search from '@lucide/svelte/icons/search';
	import { goto } from '$app/navigation';

	// The search box at the top of the pages that aren't the Photos page: Enter opens the Photos
	// page with what was typed as its text search, where it can be made into tags.
	let text = $state('');

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const q = text.trim();
		void goto(q ? `/?q=${encodeURIComponent(q)}` : '/');
	}
</script>

<form role="search" onsubmit={submit}>
	<Search size={18} strokeWidth={1.75} aria-hidden="true" />
	<input type="search" placeholder="Search your photos" aria-label="Search your photos" autocomplete="off" bind:value={text} />
</form>

<style>
	form {
		display: flex;
		align-items: center;
		gap: 10px;
		box-sizing: border-box;
		height: 44px;
		max-width: 520px;
		padding: 0 14px;
		background: var(--surface);
		border: 1px solid var(--line);
		border-radius: 12px;
		color: var(--muted);
	}
	form:focus-within { border-color: var(--accent); }
	form :global(svg) { flex: none; }
	form input { flex: 1; min-width: 0; padding: 0; border: 0; outline: 0; background: none; color: var(--fg); }
</style>
