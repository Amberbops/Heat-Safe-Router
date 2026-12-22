import type { Coordinates } from '../types/route';

export interface CityConfig {
  id: string;
  name: string;
  region: string;
  label: string;
  enabled: boolean;
  defaultOrigin: Coordinates;
  defaultDestination: Coordinates;
  center: Coordinates;
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
}

export const INDIA_BOUNDS = {
  minLat: 6.5,
  maxLat: 37.6,
  minLon: 68.1,
  maxLon: 97.4,
};

export const MAX_PEDESTRIAN_DISTANCE_KM = 100;

export const SUPPORTED_CITIES: Record<string, CityConfig> = {
  india: {
    id: 'india',
    name: 'All India',
    region: 'Urban & Rural Nationwide (PathExists)',
    label: 'All India — Urban, Town & Rural Anywhere',
    enabled: true,
    defaultOrigin: { lat: 22.7196, lon: 75.8577 },
    defaultDestination: { lat: 22.7256, lon: 75.8656 },
    center: { lat: 22.7196, lon: 75.8577 },
    bounds: INDIA_BOUNDS,
  },
  indore: {
    id: 'indore',
    name: 'Indore',
    region: 'Madhya Pradesh',
    label: 'Indore, Madhya Pradesh',
    enabled: true,
    defaultOrigin: { lat: 22.7196, lon: 75.8577 },
    defaultDestination: { lat: 22.7256, lon: 75.8656 },
    center: { lat: 22.7196, lon: 75.8577 },
    bounds: INDIA_BOUNDS,
  },
  bhopal: {
    id: 'bhopal',
    name: 'Bhopal',
    region: 'Madhya Pradesh',
    label: 'Bhopal, Madhya Pradesh',
    enabled: true,
    defaultOrigin: { lat: 23.2599, lon: 77.4126 },
    defaultDestination: { lat: 23.2487, lon: 77.4066 },
    center: { lat: 23.2599, lon: 77.4126 },
    bounds: INDIA_BOUNDS,
  },
  delhi: {
    id: 'delhi',
    name: 'Delhi NCR',
    region: 'Delhi',
    label: 'Delhi NCR',
    enabled: true,
    defaultOrigin: { lat: 28.6315, lon: 77.2167 },
    defaultDestination: { lat: 28.6129, lon: 77.2295 },
    center: { lat: 28.622, lon: 77.222 },
    bounds: INDIA_BOUNDS,
  },
  mumbai: {
    id: 'mumbai',
    name: 'Mumbai',
    region: 'Maharashtra',
    label: 'Mumbai, Maharashtra',
    enabled: true,
    defaultOrigin: { lat: 18.922, lon: 72.8347 },
    defaultDestination: { lat: 18.9438, lon: 72.8235 },
    center: { lat: 18.932, lon: 72.829 },
    bounds: INDIA_BOUNDS,
  },
  bengaluru: {
    id: 'bengaluru',
    name: 'Bengaluru',
    region: 'Karnataka',
    label: 'Bengaluru, Karnataka',
    enabled: true,
    defaultOrigin: { lat: 12.9763, lon: 77.5929 },
    defaultDestination: { lat: 12.9719, lon: 77.6061 },
    center: { lat: 12.974, lon: 77.599 },
    bounds: INDIA_BOUNDS,
  },
  chennai: {
    id: 'chennai',
    name: 'Chennai',
    region: 'Tamil Nadu',
    label: 'Chennai, Tamil Nadu',
    enabled: true,
    defaultOrigin: { lat: 13.0604, lon: 80.2496 },
    defaultDestination: { lat: 13.05, lon: 80.2824 },
    center: { lat: 13.055, lon: 80.266 },
    bounds: INDIA_BOUNDS,
  },
  kolkata: {
    id: 'kolkata',
    name: 'Kolkata',
    region: 'West Bengal',
    label: 'Kolkata, West Bengal',
    enabled: true,
    defaultOrigin: { lat: 22.5527, lon: 88.3523 },
    defaultDestination: { lat: 22.5448, lon: 88.3426 },
    center: { lat: 22.549, lon: 88.348 },
    bounds: INDIA_BOUNDS,
  },
  hyderabad: {
    id: 'hyderabad',
    name: 'Hyderabad',
    region: 'Telangana',
    label: 'Hyderabad, Telangana',
    enabled: true,
    defaultOrigin: { lat: 17.3616, lon: 78.4747 },
    defaultDestination: { lat: 17.3753, lon: 78.4744 },
    center: { lat: 17.368, lon: 78.474 },
    bounds: INDIA_BOUNDS,
  },
  jaipur: {
    id: 'jaipur',
    name: 'Jaipur',
    region: 'Rajasthan',
    label: 'Jaipur, Rajasthan',
    enabled: true,
    defaultOrigin: { lat: 26.9239, lon: 75.8267 },
    defaultDestination: { lat: 26.9124, lon: 75.7873 },
    center: { lat: 26.918, lon: 75.807 },
    bounds: INDIA_BOUNDS,
  },
};

export const INITIAL_CITY_ID = 'india';

export const getEnabledCities = (): CityConfig[] =>
  Object.values(SUPPORTED_CITIES).filter((city) => city.enabled);
