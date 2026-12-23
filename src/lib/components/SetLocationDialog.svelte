<script lang="ts">
	import L from 'leaflet';
	import 'leaflet/dist/leaflet.css';
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import PlaceSearch from '#lib/components/PlaceSearch.svelte';
	import type { NamedPlace } from '#lib/trips.ts';

	// Says where photos without a position were taken: a place found by name, or a click on the
	// map. Photos with a position from their file keep it.
	let {
		ids,
		start,
		onapply,
		onclose
	}: {
		ids: number[];
		/** The position the photos have now, to start from. */
		start?: { lat: number; lon: number } | null;
		/** The position to give the photos, or `clear` to take away the ones they were given. */
		onapply: (change: { lat: number; lon: number } | { clear: true }) => void;
		onclose: () => void;
	} = $props();

	let dialog: HTMLDialogElement;
	let mapEl: HTMLDivElement;
	let map: L.Map;
	let marker: L.Marker | null = null;

	let at = $state<{ lat: number; lon: number } | null>(null);
	let place = $state<NamedPlace | null>(null);
	/** How many of the photos have a position from the file, and how many were given one. */
	let has = $state<{ total: number; gps: number; given: number } | null>(null);
	let open = $derived(has ? has.total - has.gps : 0);

	const round = (n: number) => Number(n.toFixed(5));
	const photos = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'photo' : 'photos'}`;

	function put(lat: number, lon: number) {
		at = { lat: round(lat), lon: round(lon) };
		if (!marker) {
			marker = L.marker([lat, lon], {
				draggable: true,
				keyboard: false,
				title: 'Drag to move',
				icon: L.divIcon({ className: 'geo-pin', iconSize: [18, 18] })
			}).addTo(map);
			marker.on('dragend', () => {
				const p = marker!.getLatLng();
				place = null;
				at = { lat: round(p.lat), lon: round(p.lng) };
			});
		} else marker.setLatLng([lat, lon]);
	}

	function pick(p: NamedPlace | null) {
		place = p;
		if (!p) return;
		put(p.lat, p.lon);
		map.setView([p.lat, p.lon], Math.max(map.getZoom(), 10));
	}

	onMount(() => {
		dialog.showModal();
		map = L.map(mapEl, { worldCopyJump: true }).setView([20, 0], 2);
		L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
			maxZoom: 19,
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
		}).addTo(map);
		map.on('click', (e) => {
			place = null;
			put(e.latlng.lat, e.latlng.lng);
		});
		if (start) {
			put(start.lat, start.lon);
			map.setView([start.lat, start.lon], 12);
		}
		void api<NonNullable<typeof has>>('/api/photos/location', { ids }).then((res) => (has = res));
		// The dialog has only just been laid out.
		requestAnimationFrame(() => map.invalidateSize());
		return () => map.remove();
	});
</script>

<dialog bind:this={dialog} onclose={onclose} aria-labelledby="place-title">
	<header>
		<h2 id="place-title">Set location</h2>
		<div class="search"><PlaceSearch {place} label="Place the photos were taken" onpick={pick} /></div>
		<span class="muted">or click the map</span>
	</header>

	<div class="map" bind:this={mapEl}></div>

	<footer>
		<span class="muted">
			{#if !has}
				&nbsp;
			{:else if !open}
				{has.total === 1 ? 'This photo has' : `All ${has.total.toLocaleString()} photos have`} a GPS position already, which stays.
			{:else}
				{photos(open)}{at ? ` at ${at.lat.toFixed(4)}, ${at.lon.toFixed(4)}` : ''}.
				{#if has.gps}{photos(has.gps)} with a GPS position {has.gps === 1 ? 'keeps' : 'keep'} it.{/if}
			{/if}
		</span>
		<span class="spacer"></span>
		{#if has?.given}
			<button class="btn" type="button" title="Take away the position that was given to {photos(has.given)}" onclick={() => onapply({ clear: true })}>
				Remove location
			</button>
		{/if}
		<button class="btn" type="button" onclick={() => dialog.close()}>Cancel</button>
		<button class="btn primary" type="button" disabled={!at || !open} onclick={() => at && onapply(at)}>Set location</button>
	</footer>
</dialog>

<style>
	dialog {
		width: min(900px, calc(100vw - 32px));
		max-width: none;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--surface);
		color: var(--fg);
		overflow: hidden;
	}
	dialog::backdrop { background: rgb(0 0 0 / 0.5); }
	header { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 16px; }
	header h2 { margin: 0; font-size: 17px; text-transform: none; }
	.search { flex: 0 1 340px; }
	.map { height: min(58vh, 560px); background: var(--hover); cursor: crosshair; }
	.map :global(.leaflet-grab) { cursor: crosshair; }
	footer { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 16px; }
	.spacer { flex: 1; }
	.map :global(.geo-pin) {
		background: #2f5fd0;
		border: 2px solid #fff;
		border-radius: 50%;
		box-shadow: 0 0 0 1px rgb(0 0 0 / 0.4);
		cursor: move;
	}
	.map :global(.leaflet-container) { font: inherit; }
</style>
