import type { LocationId } from './locations';
import type { WeatherMode } from './weather';

export interface WeatherPlace {
  name: string;
  lat: number;
  lon: number;
}

/**
 * Real-world reference coordinates used to look up live weather for each
 * procedurally generated Stillwater location (Open-Meteo, no API key required).
 */
export const LOCATION_WEATHER_PLACES: Record<LocationId, WeatherPlace> = {
  'alpine-lake': { name: 'Banff, Alberta', lat: 51.1784, lon: -115.5708 },
  'misty-cove': { name: 'Pacific Rim, British Columbia', lat: 49.06, lon: -125.75 },
  'dolomite-fjord': { name: 'Lofoten, Norway', lat: 68.209, lon: 13.61 },
  'cypress-bayou': { name: 'Atchafalaya Basin, Louisiana', lat: 30.28, lon: -91.42 },
  'reed-slough': { name: 'Everglades, Florida', lat: 25.32, lon: -80.93 },
  'dusk-lagoon': { name: 'Kerala Backwaters, India', lat: 9.5, lon: 76.34 },
  'frostpeak-basin': { name: 'Zermatt, Switzerland', lat: 46.0207, lon: 7.7491 },
  'eaglehorn-peak': { name: 'Chamonix, France', lat: 45.9237, lon: 6.8694 },
  'sunken-caldera': { name: 'Yellowstone Caldera, Wyoming', lat: 44.428, lon: -110.5885 },
  'redstone-gorge': { name: 'Sedona, Arizona', lat: 34.8697, lon: -111.761 },
};

export interface LiveWeatherData {
  weatherCode: number;
  conditionLabel: string;
  temperatureC: number;
  windKmh: number;
  cloudCover: number;
  precipitationMm: number;
  isDay: boolean;
  mode: WeatherMode;
  placeName: string;
  fetchedAt: number;
}

export type LiveWeatherStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface LiveWeatherState {
  status: LiveWeatherStatus;
  data: LiveWeatherData | null;
  error: string;
}

/** Maps WMO weather interpretation codes to Stillwater's visual weather moods. */
export function mapWeatherCodeToMode(code: number): WeatherMode {
  if (code === 0 || code === 1 || code === 2) return 'clear';
  if (code === 3) return 'overcast';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 71 && code <= 77) return 'snow';
  if (code === 85 || code === 86) return 'snow';
  if (code >= 51 && code <= 67) return 'rain';
  if (code >= 80 && code <= 82) return 'rain';
  if (code >= 95 && code <= 99) return 'rain';
  return 'clear';
}

export function describeWeatherCode(code: number): string {
  switch (code) {
    case 0:
      return 'Clear sky';
    case 1:
      return 'Mainly clear';
    case 2:
      return 'Partly cloudy';
    case 3:
      return 'Overcast';
    case 45:
      return 'Fog';
    case 48:
      return 'Rime fog';
    case 51:
      return 'Light drizzle';
    case 53:
      return 'Drizzle';
    case 55:
      return 'Dense drizzle';
    case 56:
    case 57:
      return 'Freezing drizzle';
    case 61:
      return 'Light rain';
    case 63:
      return 'Rain';
    case 65:
      return 'Heavy rain';
    case 66:
    case 67:
      return 'Freezing rain';
    case 71:
      return 'Light snow';
    case 73:
      return 'Snow';
    case 75:
      return 'Heavy snow';
    case 77:
      return 'Snow grains';
    case 80:
      return 'Light showers';
    case 81:
      return 'Rain showers';
    case 82:
      return 'Heavy showers';
    case 85:
    case 86:
      return 'Snow showers';
    case 95:
      return 'Thunderstorm';
    case 96:
    case 99:
      return 'Thunderstorm with hail';
    default:
      return 'Current conditions';
  }
}

interface OpenMeteoResponse {
  current?: {
    temperature_2m?: number;
    precipitation?: number;
    weather_code?: number;
    cloud_cover?: number;
    wind_speed_10m?: number;
    is_day?: number;
  };
}

export async function fetchLiveWeather(
  locId: LocationId,
  signal?: AbortSignal
): Promise<LiveWeatherData> {
  const place = LOCATION_WEATHER_PLACES[locId] ?? LOCATION_WEATHER_PLACES['alpine-lake'];
  const params = new URLSearchParams({
    latitude: String(place.lat),
    longitude: String(place.lon),
    current:
      'temperature_2m,precipitation,weather_code,cloud_cover,wind_speed_10m,is_day',
    wind_speed_unit: 'kmh',
    timezone: 'auto',
  });
  const url = `https://api.open-meteo.com/v1/forecast?${params.toString()}`;
  const response = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`Open-Meteo request failed (${response.status})`);
  }
  const json = (await response.json()) as OpenMeteoResponse;
  const current = json.current;
  if (!current || typeof current.weather_code !== 'number') {
    throw new Error('Live weather response missing current conditions');
  }

  const code = Math.round(current.weather_code);
  return {
    weatherCode: code,
    conditionLabel: describeWeatherCode(code),
    temperatureC: Number.isFinite(current.temperature_2m) ? Number(current.temperature_2m) : 0,
    windKmh: Number.isFinite(current.wind_speed_10m) ? Number(current.wind_speed_10m) : 0,
    cloudCover: Number.isFinite(current.cloud_cover) ? Number(current.cloud_cover) : 0,
    precipitationMm: Number.isFinite(current.precipitation) ? Number(current.precipitation) : 0,
    isDay: current.is_day !== 0,
    mode: mapWeatherCodeToMode(code),
    placeName: place.name,
    fetchedAt: Date.now(),
  };
}
