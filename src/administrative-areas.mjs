import { matchProvince } from '../provinces.mjs';
import { provinceRows, wardRowsByProvince } from './administrative-data.mjs';

const provincesByCode = new Map(provinceRows);
const codesByProvince = new Map(provinceRows.map(([code, name]) => [name, code]));
const wardsByProvince = new Map();
for (const [provinceCode, rows] of Object.entries(wardRowsByProvince)) {
  const wards = rows.map(([code, name]) => ({ code, name }));
  wardsByProvince.set(provinceCode, wards.sort((a, b) => a.name.localeCompare(b.name, 'vi')));
}

export function findProvince(value, normalize) {
  const input = String(value ?? '').trim();
  const name = provincesByCode.get(input) ?? matchProvince(input, normalize);
  return name && { code: codesByProvince.get(name), name };
}

export function wardOptions(value, normalize) {
  const province = findProvince(value, normalize);
  return wardsByProvince.get(province?.code) ?? [];
}
