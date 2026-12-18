<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client.ts';
	import CardTitle from '#lib/components/CardTitle.svelte';

	type Person = { id: number; name: string; auto: number; photos: number; faces: number; samples: number[] };

	let people = $state<Person[]>([]);
	let loaded = $state(false);
	let failed = $state<string | null>(null);
	let minPhotos = $state(5);

	async function load() {
		people = (await api<{ people: Person[] }>('/api/people')).people;
		loaded = true;
	}
	onMount(load);

	async function rename(person: Person, name: string) {
		if (!name || name === person.name) return;
		failed = null;
		try {
			await api(`/api/people/${person.id}`, { name });
			await load();
		} catch (e) {
			failed = (e as Error).message;
		}
	}

	let named = $derived(people.filter((p) => !p.auto));
	let unnamed = $derived(people.filter((p) => p.auto && p.photos >= minPhotos));
	let hidden = $derived(people.filter((p) => p.auto).length - unnamed.length);
</script>

<h1>People</h1>
<p class="muted intro">
	Faces are grouped automatically. Name a group from the menu beside it. Giving two groups the same name merges them.
	To fix a single wrong face, open the photo and rename the face there.
</p>
{#if failed}<p class="error">{failed}</p>{/if}

{#snippet card(person: Person)}
	<li class="card">
		<a class="samples" href="/?tags={person.id}" aria-label="Photos of {person.name}">
			<!-- Someone with a name gets their best face. Someone without gets four, to tell who it is,
			     or the best one alone when there aren't four. -->
			{#each person.auto && person.samples.length >= 4 ? person.samples.slice(0, 4) : person.samples.slice(0, 1) as face (face)}
				<img src="/api/faces/{face}" alt="" loading="lazy" />
			{/each}
		</a>
		<CardTitle
			name={person.name}
			href="/?tags={person.id}"
			rename={person.auto ? 'Name' : 'Rename'}
			value={person.auto ? '' : person.name}
			placeholder={person.auto ? 'Who is this?' : undefined}
			list="names"
			onrename={(name) => rename(person, name)}
		/>
		<span class="muted count">{person.photos.toLocaleString()} {person.photos === 1 ? 'photo' : 'photos'}</span>
	</li>
{/snippet}

{#if named.length}
	<h2>Named</h2>
	<ul class="cards">
		{#each named as person (person.id)}{@render card(person)}{/each}
	</ul>
{/if}

{#if people.some((p) => p.auto)}
	<div class="unnamed-head">
		<h2>Unnamed</h2>
		<label class="muted">
			At least
			<select bind:value={minPhotos}>
				<option value={1}>1 photo</option>
				<option value={2}>2 photos</option>
				<option value={5}>5 photos</option>
				<option value={20}>20 photos</option>
			</select>
			{#if hidden}· {hidden} hidden{/if}
		</label>
	</div>
	<ul class="cards">
		{#each unnamed as person (person.id)}{@render card(person)}{/each}
	</ul>
{:else if loaded && !people.length}
	<p class="muted">No faces found yet.</p>
{/if}

<datalist id="names">
	{#each named as person}<option value={person.name}></option>{/each}
</datalist>

<style>
	.intro { max-width: 70ch; }
	.cards { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 16px; }
	.card { background: var(--surface); border: 1px solid var(--line); border-radius: 16px; padding: 8px; display: grid; gap: 8px; align-content: start; }
	/* A square: one face fills it, four make a 2x2 grid. */
	.samples { border-radius: 10px; overflow: hidden; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-template-rows: repeat(2, minmax(0, 1fr)); gap: 3px; aspect-ratio: 1; }
	.samples img { width: 100%; height: 100%; object-fit: cover; display: block; }
	.samples img:only-child { grid-area: 1 / 1 / -1 / -1; }
	.count { font-size: 13px; }
	.unnamed-head { display: flex; align-items: baseline; gap: 16px; margin-top: 24px; }
	.unnamed-head h2 { margin: 0 0 8px; }
	.error { color: var(--danger); }
</style>
