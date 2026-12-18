<script lang="ts">
	import L from 'leaflet';
	import 'leaflet/dist/leaflet.css';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { api } from '#lib/client.ts';

	type Cluster = { lat: number; lon: number; count: number; km: number; photos: number[] };

	const CELL_PX = 150; // on-screen size of a cluster cell
	const PER_CLUSTER = 7;
	const VIEW_KEY = 'everyphoto.mapView';

	let mapEl: HTMLDivElement;
	let located = $state<number | null>(null);
	let visible = $state(0);

	// Stable pseudo-random values per photo, so piles don't reshuffle on every pan.
	function rand(seed: number, salt: number): number {
		let x = (seed * 2654435761 + salt * 40503) >>> 0;
		x ^= x >>> 15;
		x = Math.imul(x, 2246822519) >>> 0;
		x ^= x >>> 13;
		return (x >>> 0) / 4294967295;
	}

	// Width and height of a print in a pile, in pixels. Keep in sync with `.pile img` in the CSS.
	const PRINT = 60;

	function pile(c: Cluster): L.DivIcon {
		// Oldest at the bottom, newest on top; each print is nudged and rotated a little.
		const spread = Math.min(8 + c.photos.length * 4, 32);
		const prints = [...c.photos]
			.reverse()
			.map((id, i, all) => {
				const top = i === all.length - 1;
				const dx = top ? 0 : (rand(id, 1) - 0.5) * 2 * spread;
				const dy = top ? 0 : (rand(id, 2) - 0.5) * 2 * spread * 0.7;
				const rot = (rand(id, 3) - 0.5) * (top ? 12 : 44);
				return `<img src="/api/photos/${id}/thumb" alt="" loading="lazy" style="transform: translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${rot.toFixed(1)}deg)">`;
			})
			.join('');
		const badge = c.count > 1 ? `<span class="badge">${c.count.toLocaleString()}</span>` : '';
		return L.divIcon({ className: 'pile', html: prints + badge, iconSize: [PRINT, PRINT] });
	}

	onMount(() => {
		const map = L.map(mapEl, { worldCopyJump: true }).setView([20, 0], 2);
		L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
			maxZoom: 19,
			attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
		}).addTo(map);
		const layer = L.layerGroup().addTo(map);
		let request = 0;

		async function refresh() {
			const id = ++request;
			const b = map.getBounds().pad(0.1);
			const cell = (360 / (256 * 2 ** map.getZoom())) * CELL_PX;
			const bbox = [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()].map((n) => n.toFixed(6)).join(',');
			const res = await api<{ clusters: Cluster[] }>(`/api/geo/clusters?bbox=${bbox}&cell=${cell}&per=${PER_CLUSTER}`);
			if (id !== request) return;
			layer.clearLayers();
			visible = 0;
			for (const c of res.clusters) {
				visible += c.count;
				const label = `${c.count.toLocaleString()} ${c.count === 1 ? 'photo' : 'photos'} here`;
				L.marker([c.lat, c.lon], { icon: pile(c), title: label, alt: label, riseOnHover: true })
					.on('click', () => goto(`/?geo=${c.lat.toFixed(5)},${c.lon.toFixed(5)},${Number(c.km.toPrecision(2))}`))
					.addTo(layer);
			}
			try {
				const at = map.getCenter();
				sessionStorage.setItem(VIEW_KEY, JSON.stringify([at.lat, at.lng, map.getZoom()]));
			} catch {
				/* storage unavailable */
			}
		}
		map.on('moveend', refresh);

		// Start where the user left off, otherwise frame every located photo.
		let saved: number[] | null = null;
		try {
			saved = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? 'null');
		} catch {
			/* ignore */
		}
		void api<{ points: { lat: number; lon: number; count: number }[] }>('/api/geo').then(({ points }) => {
			located = points.reduce((sum, p) => sum + p.count, 0);
			if (saved) map.setView([saved[0], saved[1]], saved[2]);
			else if (points.length) map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lon])).pad(0.2), { maxZoom: 15 });
			void refresh();
		});

		return () => map.remove();
	});
</script>

<div class="wrap">
	<div class="map" bind:this={mapEl}></div>
	<p class="muted note">
		{#if located === 0}
			No analyzed photos have a GPS position yet.
		{:else if located != null}
			{visible.toLocaleString()} of {located.toLocaleString()} located photos in view. Each pile shows its newest photos; click one to open all photos from that spot.
		{/if}
	</p>
</div>

<style>
	.wrap { display: flex; flex-direction: column; height: calc(100vh - var(--header-h, 0px) - 56px); min-height: 360px; }
	.map { flex: 1; border: 1px solid var(--line); border-radius: 16px; background: var(--placeholder); z-index: 0; }
	.note { margin: 8px 0 0; font-size: 13px; }
	.map :global(.leaflet-container) { font: inherit; }
	.map :global(.pile) { cursor: pointer; }
	.map :global(.pile img) {
		position: absolute;
		inset: 0;
		width: 60px;
		height: 60px;
		box-sizing: border-box;
		object-fit: cover;
		background: #ddd;
		border: 3px solid #fff;
		border-radius: 2px;
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.45);
	}
	.map :global(.pile:hover img:last-of-type) { outline: 2px solid #1d6b57; }
	.map :global(.pile .badge) {
		position: absolute;
		top: -9px;
		right: -11px;
		min-width: 14px;
		padding: 1px 6px;
		border-radius: 10px;
		background: #1c1d1f;
		color: #fff;
		font-size: 12px;
		font-weight: 600;
		text-align: center;
		font-variant-numeric: tabular-nums;
		box-shadow: 0 0 0 2px #fff;
	}
</style>
