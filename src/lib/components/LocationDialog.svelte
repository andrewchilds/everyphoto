<script lang="ts">
	import L from 'leaflet';
	import 'leaflet/dist/leaflet.css';
	import { onMount } from 'svelte';
	import { api, type Geo } from '#lib/client.ts';

	let {
		initial,
		query,
		onapply,
		onclose
	}: {
		initial: Geo | null;
		/** Current non-geo filter as a query string; the map shows photos matching it. */
		query: string;
		onapply: (geo: Geo | null) => void;
		onclose: () => void;
	} = $props();

	let dialog: HTMLDialogElement;
	let mapEl: HTMLDivElement;
	let map: L.Map;
	let circle: L.Circle | null = null;
	let handle: L.Marker | null = null;

	let center = $state<{ lat: number; lon: number } | null>(null);
	let km = $state(1);
	let drawing = $state(true);
	let located = $state<number | null>(null); // photos with a position under the current filter
	let inside = $state(0);
	let points: { lat: number; lon: number; count: number }[] = [];

	const round = (n: number, digits: number) => Number(n.toFixed(digits));
	const niceKm = (v: number) => (v >= 10 ? Math.round(v) : v >= 1 ? round(v, 1) : round(v, 2));

	function countInside() {
		if (!center) return (inside = 0);
		const c = L.latLng(center.lat, center.lon);
		inside = points.reduce((sum, p) => sum + (c.distanceTo([p.lat, p.lon]) <= km * 1000 ? p.count : 0), 0);
	}

	function render() {
		if (!center) {
			circle?.remove();
			handle?.remove();
			circle = handle = null;
			return;
		}
		const at = L.latLng(center.lat, center.lon);
		if (!circle) {
			circle = L.circle(at, { radius: km * 1000, color: '#2f5fd0', weight: 2, fillOpacity: 0.12, interactive: false }).addTo(map);
		} else {
			circle.setLatLng(at).setRadius(km * 1000);
		}
		countInside();
	}

	/** Draggable centre dot, added once a circle is finished. */
	function addHandle() {
		if (!center || handle) return;
		handle = L.marker([center.lat, center.lon], {
			draggable: true,
			keyboard: false,
			title: 'Drag to move the circle',
			icon: L.divIcon({ className: 'geo-handle', iconSize: [16, 16] })
		}).addTo(map);
		handle.on('drag', () => {
			const p = handle!.getLatLng();
			center = { lat: p.lat, lon: p.lng };
			render();
		});
	}

	function startDrawing() {
		center = null;
		render();
		drawing = true;
	}

	function onRadiusInput(e: Event) {
		const v = Number((e.currentTarget as HTMLInputElement).value);
		if (v > 0) {
			km = v;
			render();
		}
	}

	function apply() {
		onapply(center ? { lat: round(center.lat, 5), lon: round(center.lon, 5), km: niceKm(km) } : null);
	}

	onMount(() => {
		dialog.showModal();
		map = L.map(mapEl, { preferCanvas: true, worldCopyJump: true }).setView([20, 0], 2);
		L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
			maxZoom: 19,
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
		}).addTo(map);

		if (initial) {
			center = { lat: initial.lat, lon: initial.lon };
			km = initial.km;
			drawing = false;
			render();
			addHandle();
			map.fitBounds(circle!.getBounds().pad(0.4));
		}

		// Drag to draw: press at the centre, release at the edge.
		let anchor: L.LatLng | null = null;
		map.on('mousedown', (e) => {
			if (!drawing || e.originalEvent.button !== 0) return;
			anchor = e.latlng;
			center = { lat: anchor.lat, lon: anchor.lng };
			km = 0.001;
			render();
		});
		map.on('mousemove', (e) => {
			if (!anchor) return;
			km = Math.max(anchor.distanceTo(e.latlng) / 1000, 0.001);
			render();
		});
		const finish = () => {
			if (!anchor) return;
			// A plain click (no drag) gets a radius of about an eighth of the visible map.
			const b = map.getBounds();
			const view = b.getNorthWest().distanceTo(b.getNorthEast()) / 1000;
			if (km < view / 100) km = view / 8;
			km = niceKm(km) || 0.01;
			anchor = null;
			drawing = false;
			render();
			addHandle();
		};
		map.on('mouseup', finish);
		map.on('mouseout', finish);

		void api<{ points: typeof points }>(`/api/geo?${query}`).then((res) => {
			points = res.points;
			located = points.reduce((sum, p) => sum + p.count, 0);
			for (const p of points) {
				L.circleMarker([p.lat, p.lon], {
					radius: Math.min(3 + Math.log2(p.count), 10),
					color: '#c2477b',
					weight: 1,
					fillOpacity: 0.55,
					interactive: false
				}).addTo(map);
			}
			if (!initial && points.length) {
				map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])).pad(0.15), { maxZoom: 14 });
			}
			circle?.bringToFront();
			countInside();
		});

		// The dialog has only just been laid out.
		requestAnimationFrame(() => map.invalidateSize());
		return () => map.remove();
	});

	// Panning is off while drawing so the drag draws instead.
	$effect(() => {
		if (!map) return;
		if (drawing) map.dragging.disable();
		else map.dragging.enable();
	});
</script>

<dialog bind:this={dialog} onclose={onclose} aria-labelledby="geo-title">
	<header>
		<h2 id="geo-title">Filter by location</h2>
		<span class="muted">
			{#if drawing}
				Drag on the map to draw a circle: press at the centre, release at the edge.
			{:else}
				Drag the dot to move the circle. Scroll to zoom.
			{/if}
		</span>
	</header>

	<div class="map" class:drawing bind:this={mapEl}></div>

	<footer>
		{#if center}
			<label>
				Radius
				<input type="number" min="0.01" step="any" value={niceKm(km)} oninput={onRadiusInput} /> km
			</label>
			<span class="muted">
				{center.lat.toFixed(4)}, {center.lon.toFixed(4)} · about {inside.toLocaleString()} {inside === 1 ? 'photo' : 'photos'} inside
			</span>
			<button class="btn" type="button" onclick={startDrawing}>Redraw</button>
		{:else if located === 0}
			<span class="muted">No photos with a GPS position match the current filters.</span>
		{:else if located != null}
			<span class="muted">{located.toLocaleString()} photos with a GPS position shown.</span>
		{/if}
		<span class="spacer"></span>
		{#if initial}
			<button class="btn" type="button" onclick={() => onapply(null)}>Remove filter</button>
		{/if}
		<button class="btn" type="button" onclick={() => dialog.close()}>Cancel</button>
		<button class="btn primary" type="button" disabled={!center || drawing} onclick={apply}>Apply</button>
	</footer>
</dialog>

<style>
	dialog {
		width: min(1000px, calc(100vw - 32px));
		max-width: none;
		padding: 0;
		border: 1px solid var(--line);
		border-radius: 10px;
		background: var(--surface);
		color: var(--fg);
		overflow: hidden;
	}
	dialog::backdrop { background: rgb(0 0 0 / 0.5); }
	header { display: flex; align-items: baseline; gap: 16px; flex-wrap: wrap; padding: 12px 16px; }
	header h2 { margin: 0; font-size: 15px; text-transform: none; }
	.map { height: min(62vh, 620px); background: var(--hover); }
	.map.drawing, .map.drawing :global(.leaflet-interactive) { cursor: crosshair; }
	footer { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 16px; }
	footer input { width: 80px; background: var(--surface); border: 1px solid var(--line); border-radius: 6px; padding: 5px 6px; }
	.spacer { flex: 1; }
	.primary { border-color: var(--accent); color: var(--accent); }
	.map :global(.geo-handle) {
		background: #2f5fd0;
		border: 2px solid #fff;
		border-radius: 50%;
		box-shadow: 0 0 0 1px rgb(0 0 0 / 0.4);
		cursor: move;
	}
	.map :global(.leaflet-container) { font: inherit; }
</style>
