// Checks src/data/espresso-data.json before a build, so a typo in the data
// fails the deploy instead of shipping a broken globe.
// Usage: node scripts/validate-data.mjs [path/to/data.json]   (runs as part of `npm run build`)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const path = process.argv[2] ?? fileURLToPath(new URL('../src/data/espresso-data.json', import.meta.url));
const errors = [];

let data;
try {
  data = JSON.parse(readFileSync(path, 'utf8'));
} catch (err) {
  console.error(`${path}: could not read as JSON\n  ${err.message}`);
  process.exit(1);
}

const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
// IDs end up in ?city=<id> links, so keep them lowercase URL-safe slugs.
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

if (!Array.isArray(data)) {
  errors.push('top level must be an array of cities');
} else if (data.length === 0) {
  errors.push('city list is empty');
} else {
  const seenIds = new Map();

  data.forEach((city, i) => {
    const where = `city #${i + 1}${isNonEmptyString(city?.id) ? ` (${city.id})` : ''}`;
    if (city === null || typeof city !== 'object' || Array.isArray(city)) {
      errors.push(`${where}: must be an object`);
      return;
    }

    for (const key of ['id', 'city', 'country']) {
      if (!isNonEmptyString(city[key])) errors.push(`${where}: "${key}" must be a non-empty string`);
    }
    if (isNonEmptyString(city.id)) {
      if (!SLUG.test(city.id)) errors.push(`${where}: "id" must be lowercase letters, digits and single hyphens`);
      if (seenIds.has(city.id)) errors.push(`${where}: duplicate id, also used by city #${seenIds.get(city.id)}`);
      else seenIds.set(city.id, i + 1);
    }

    if (!isNumber(city.latitude) || city.latitude < -90 || city.latitude > 90) {
      errors.push(`${where}: "latitude" must be a number from -90 to 90 (got ${JSON.stringify(city.latitude)})`);
    }
    if (!isNumber(city.longitude) || city.longitude < -180 || city.longitude > 180) {
      errors.push(`${where}: "longitude" must be a number from -180 to 180 (got ${JSON.stringify(city.longitude)})`);
    }

    if (!Array.isArray(city.cafes)) {
      errors.push(`${where}: "cafes" must be an array`);
      return;
    }
    if (city.cafes.length === 0) errors.push(`${where}: "cafes" is empty`);

    const seenNames = new Set();
    city.cafes.forEach((cafe, j) => {
      const cafeWhere = `${where}, cafe #${j + 1}${isNonEmptyString(cafe?.name) ? ` (${cafe.name})` : ''}`;
      if (cafe === null || typeof cafe !== 'object' || Array.isArray(cafe)) {
        errors.push(`${cafeWhere}: must be an object`);
        return;
      }
      if (!isNonEmptyString(cafe.name)) {
        errors.push(`${cafeWhere}: "name" must be a non-empty string`);
      } else {
        const key = cafe.name.trim().toLowerCase();
        if (seenNames.has(key)) errors.push(`${cafeWhere}: listed twice in this city`);
        seenNames.add(key);
      }
      if (!isNonEmptyString(cafe.description)) {
        errors.push(`${cafeWhere}: "description" must be a non-empty string (use "UNVERIFIED" if nothing could be sourced)`);
      }
      // The panel draws whole stars and hides a falsy rating, so only 1-5 integers display correctly.
      if ('rating' in cafe && !(Number.isInteger(cafe.rating) && cafe.rating >= 1 && cafe.rating <= 5)) {
        errors.push(`${cafeWhere}: "rating" must be a whole number from 1 to 5, or left out (got ${JSON.stringify(cafe.rating)})`);
      }
    });
  });
}

if (errors.length) {
  console.error(`${path}: ${errors.length} problem${errors.length === 1 ? '' : 's'}`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

const cafes = data.reduce((n, c) => n + c.cafes.length, 0);
console.log(`espresso data OK: ${data.length} cities, ${cafes} cafes`);
