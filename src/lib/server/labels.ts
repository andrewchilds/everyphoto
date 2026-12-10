// Maps Apple Vision classifier identifiers onto Everyphoto tag types.

export const LABEL_MIN_CONFIDENCE = 0.35;

// Too abstract to be useful as tags.
const IGNORE = new Set([
	'structure', 'material', 'conveyance', 'portal', 'land', 'liquid', 'machine', 'container',
	'housewares', 'textile', 'wood_processed', 'wood_natural', 'raw_glass', 'frame', 'light',
	'media', 'tool', 'utensil', 'tableware', 'decoration', 'consumer_electronics', 'optical_equipment'
]);

// Kinds of text-bearing image.
const TEXT = new Set([
	'document', 'screenshot', 'handwriting', 'printed_page', 'receipt', 'chart', 'diagram', 'map',
	'newspaper', 'magazine', 'book', 'ticket', 'coupon', 'passport', 'calendar', 'whiteboard',
	'chalkboard', 'flipchart', 'sticky_note', 'checkbook', 'gift_card', 'credit_card',
	'license_plate', 'street_sign', 'sign', 'billboards', 'banner', 'scoreboard', 'envelope'
]);

// Scenes, settings, weather, events and activities.
const THEME = new Set([
	// who is in it
	'people', 'adult', 'child', 'teen', 'baby', 'crowd',
	// places
	'airport', 'alley', 'amusement_park', 'aquarium', 'arena', 'auditorium', 'bar', 'bathroom_room',
	'beach', 'bedroom', 'canyon', 'casino', 'cave', 'cellar', 'cityscape', 'classroom', 'cliff',
	'coral_reef', 'creek', 'desert', 'dining_room', 'fairground', 'farm', 'forest', 'garage',
	'garden', 'glacier', 'golf_course', 'greenhouse', 'harbour', 'health_club', 'hill', 'hospital',
	'interior_room', 'interior_shop', 'island', 'jungle', 'kitchen_room', 'lake', 'library',
	'living_room', 'mountain', 'museum', 'nightclub', 'ocean', 'orchard', 'outdoor', 'park',
	'parking_lot', 'patio', 'playground', 'pool', 'restaurant', 'rice_field', 'river', 'road',
	'ruins', 'sand_dune', 'shore', 'skatepark', 'stadium', 'storefront', 'street', 'theater',
	'trail', 'train_station', 'underwater', 'vineyard', 'volcano', 'water_body', 'waterfall',
	'waterways', 'wetland', 'zoo', 'agriculture', 'rink', 'shipyard', 'hangar',
	// sky, weather, time of day
	'sky', 'blue_sky', 'cloudy', 'night_sky', 'daytime', 'sunset_sunrise', 'aurora', 'rainbow',
	'storm', 'thunderstorm', 'lightning', 'blizzard', 'snow', 'haze', 'tornado',
	// events
	'wedding', 'graduation', 'celebration', 'ceremony', 'concert', 'conference', 'parade',
	'carnival', 'circus', 'performance', 'fireworks', 'pyrotechnics', 'airshow', 'rodeo',
	'dragon_parade', 'grand_prix',
	// activities
	'art', 'music', 'games', 'recreation', 'sport', 'athletics', 'ballgames', 'camping', 'hiking',
	'cycling', 'dancing', 'ballet', 'bellydance', 'breakdancing', 'hula', 'samba', 'fishing',
	'hunting', 'workout', 'yoga', 'swimming', 'surfing', 'skiing', 'snowboarding', 'skating',
	'ice_skating', 'rollerskating', 'skateboarding', 'sledding', 'rock_climbing', 'rafting',
	'scuba', 'snorkeling', 'sunbathing', 'diving', 'skydiving', 'parasailing', 'kiteboarding',
	'wakeboarding', 'windsurfing', 'watersport', 'winter_sport', 'martial_arts', 'boxing',
	'kickboxing', 'wrestling', 'sumo', 'gymnastics', 'cheerleading', 'juggling', 'karaoke',
	'soccer', 'baseball', 'basketball', 'football', 'tennis', 'golf', 'hockey', 'rugby',
	'volleyball', 'softball', 'badminton', 'bowling', 'billiards', 'archery', 'cricket_sport',
	'equestrian', 'dressage', 'polo', 'motorsport', 'motocross', 'nascar', 'squash_sport',
	'ping_pong', 'fencing_sport', 'waterpolo', 'paintball', 'bullfighting', 'beekeeping', 'sewing',
	'poker', 'chess', 'backgammon', 'board_game', 'videogame', 'puzzles', 'bungee'
]);

const RENAME: Record<string, string> = {
	sunset_sunrise: 'sunset / sunrise',
	bathroom_room: 'bathroom',
	kitchen_room: 'kitchen',
	interior_room: 'indoor room',
	interior_shop: 'shop interior',
	cricket_sport: 'cricket',
	squash_sport: 'squash',
	fencing_sport: 'fencing',
	house_single: 'house',
	train_real: 'train'
};

export type TagType = 'person' | 'object' | 'theme' | 'text';

export function classifyLabel(id: string): { type: TagType; name: string } | null {
	if (IGNORE.has(id)) return null;
	const name = RENAME[id] ?? id.replaceAll('_', ' ');
	if (TEXT.has(id)) return { type: 'text', name };
	if (THEME.has(id)) return { type: 'theme', name };
	return { type: 'object', name };
}
