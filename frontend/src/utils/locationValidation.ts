import {
  INDIA_BOUNDS,
  MAX_PEDESTRIAN_DISTANCE_KM,
  type CityConfig,
} from '../config/supportedCities';
import type { Coordinates } from '../types/route';

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

const MIN_DISTANCE_DEGREES = 0.0001; // ~11 meters

function haversineKm(a: Coordinates, b: Coordinates): number {
  const R = 6371.0;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function parseCoordinateInput(latStr: string, lonStr: string): Coordinates | null {
  const lat = Number(latStr.trim());
  const lon = Number(lonStr.trim());
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    latStr.trim() === '' ||
    lonStr.trim() === ''
  ) {
    return null;
  }
  return { lat, lon };
}

export function isWithinIndiaBounds(coord: Coordinates): boolean {
  return (
    coord.lat >= INDIA_BOUNDS.minLat &&
    coord.lat <= INDIA_BOUNDS.maxLat &&
    coord.lon >= INDIA_BOUNDS.minLon &&
    coord.lon <= INDIA_BOUNDS.maxLon
  );
}

export function isWithinCityBounds(coord: Coordinates, _city?: CityConfig): boolean {
  return isWithinIndiaBounds(coord);
}

export function validateRouteCoordinates(
  originLatStr: string,
  originLonStr: string,
  destLatStr: string,
  destLonStr: string,
  _city?: CityConfig
): { valid: boolean; error?: string; origin?: Coordinates; destination?: Coordinates } {
  const origin = parseCoordinateInput(originLatStr, originLonStr);
  const destination = parseCoordinateInput(destLatStr, destLonStr);

  if (!origin || !destination) {
    return {
      valid: false,
      error: 'Please enter valid numeric latitude and longitude coordinates for both points.',
    };
  }

  if (
    origin.lat < -90 ||
    origin.lat > 90 ||
    destination.lat < -90 ||
    destination.lat > 90 ||
    origin.lon < -180 ||
    origin.lon > 180 ||
    destination.lon < -180 ||
    destination.lon > 180
  ) {
    return {
      valid: false,
      error: 'Coordinates are outside valid geographical ranges (-90 to 90 lat, -180 to 180 lon).',
    };
  }

  if (!isWithinIndiaBounds(origin) || !isWithinIndiaBounds(destination)) {
    return {
      valid: false,
      error:
        'Coordinates are outside the supported All-India coverage bounds (6.5°N–37.6°N, 68.1°E–97.4°E).',
    };
  }

  const latDiff = Math.abs(origin.lat - destination.lat);
  const lonDiff = Math.abs(origin.lon - destination.lon);
  if (latDiff < MIN_DISTANCE_DEGREES && lonDiff < MIN_DISTANCE_DEGREES) {
    return {
      valid: false,
      error:
        'Starting point and destination are effectively identical. Please select two distinct locations.',
    };
  }

  const km = haversineKm(origin, destination);
  if (km > MAX_PEDESTRIAN_DISTANCE_KM) {
    return {
      valid: false,
      error: `Straight-line distance (${km.toFixed(1)} km) exceeds the ${MAX_PEDESTRIAN_DISTANCE_KM} km walking route limit.`,
    };
  }

  return { valid: true, origin, destination };
}
