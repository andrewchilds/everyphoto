// Builds src/lib/server/places.tsv, the offline gazetteer that names trips, from GeoNames dumps
// (https://download.geonames.org/export/dump/, CC BY 4.0). Give it a directory holding
// cities5000.txt, admin1CodesASCII.txt and countryInfo.txt:
//
//   node scripts/build-places.mjs /path/to/geonames
//
// The file has three kinds of line, told apart by the first field:
//   C <country code> <name> <continent code>
//   R <country.region code> <name>
//   P <name> <lat> <lon> <country.region code> <population>
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) {
	console.error('usage: node scripts/build-places.mjs <directory of GeoNames dumps>');
	process.exit(1);
}
const rows = (name) =>
	readFileSync(join(dir, name), 'utf8')
		.split('\n')
		.filter((line) => line && !line.startsWith('#'))
		.map((line) => line.split('\t'));

// Sections of a city (PPLX) would name a trip after a neighbourhood; the rest are places that no
// longer exist or aren't lived in.
const SKIP = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']);
const places = [];
const usedRegions = new Set();
const usedCountries = new Set();
for (const r of rows('cities5000.txt')) {
	const [, name, , , lat, lon, , code, country, , admin1, , , , population] = r;
	if (SKIP.has(code) || !country) continue;
	const region = admin1 ? `${country}.${admin1}` : country;
	usedRegions.add(region);
	usedCountries.add(country);
	places.push(['P', name, Number(lat).toFixed(2), Number(lon).toFixed(2), region, population].join('\t'));
}

const countries = rows('countryInfo.txt')
	.filter((r) => usedCountries.has(r[0]))
	.map((r) => ['C', r[0], r[4], r[8]].join('\t'));
const regions = rows('admin1CodesASCII.txt')
	.filter((r) => usedRegions.has(r[0]))
	.map((r) => ['R', r[0], r[1]].join('\t'));

const out = new URL('../src/lib/server/places.tsv', import.meta.url);
writeFileSync(out, [...countries, ...regions, ...places].join('\n') + '\n');
console.log(`${countries.length} countries, ${regions.length} regions, ${places.length} places`);
