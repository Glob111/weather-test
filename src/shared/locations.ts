import { latLngToCell, cellToBoundary } from 'h3-js';
import type { Location, Scenario } from './types.ts';

export const H3_RESOLUTION = 5;

const make = (
  userId: number,
  slug: string,
  city: string,
  lat: number,
  lng: number,
  scenario: Scenario,
  userName: string,
): Location => {
  const cellId = latLngToCell(lat, lng, H3_RESOLUTION);
  return { slug, city, lat, lng, scenario, cellId, boundary: cellToBoundary(cellId), user: { id: userId, name: userName } };
};

export const LOCATIONS = [
  make(1, 'kyiv', 'Київ', 50.4501, 30.5234, 'rain', 'Олена'),
  make(2, 'lviv', 'Львів', 49.8397, 24.0297, 'hail', 'Тарас'),
  make(3, 'odesa', 'Одеса', 46.4825, 30.7233, 'sunny', 'Марія'),
  make(4, 'kharkiv', 'Харків', 49.9935, 36.2304, 'morningRain', 'Андрій'),
];
