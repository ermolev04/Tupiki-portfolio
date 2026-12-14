import { readFileSync } from 'node:fs';
const root = new URL('../../', import.meta.url);
const read = name => JSON.parse(readFileSync(new URL(`content/catalog/${name}.json`, root), 'utf8'));
const index = (rows, field) => Object.fromEntries(rows.map(row => [row[field], row]));
export const catalog = {
  species: index(read('creatures'), 'symbol'), moves: index(read('moves'), 'symbol'),
  growth: index(read('experience'), 'id'), natures: read('natures'),
  types: index(read('types'), 'symbol'), effectiveness: read('type_effectiveness').default_matrix,
  items: index(read('items'), 'itemId')
};
export const config = JSON.parse(readFileSync(new URL('config/balance.json', root), 'utf8'));
