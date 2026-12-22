import { describe, expect, test } from 'bun:test';
import { LOCATIONS } from '../locations';
import {
  LOCATION_WEATHER_PLACES,
  describeWeatherCode,
  mapWeatherCodeToMode,
} from '../liveWeather';

describe('live weather mapping', () => {
  test('maps WMO codes to Stillwater weather moods', () => {
    expect(mapWeatherCodeToMode(0)).toBe('clear');
    expect(mapWeatherCodeToMode(2)).toBe('clear');
    expect(mapWeatherCodeToMode(3)).toBe('overcast');
    expect(mapWeatherCodeToMode(45)).toBe('fog');
    expect(mapWeatherCodeToMode(48)).toBe('fog');
    expect(mapWeatherCodeToMode(61)).toBe('rain');
    expect(mapWeatherCodeToMode(82)).toBe('rain');
    expect(mapWeatherCodeToMode(95)).toBe('rain');
    expect(mapWeatherCodeToMode(71)).toBe('snow');
    expect(mapWeatherCodeToMode(86)).toBe('snow');
    expect(mapWeatherCodeToMode(999)).toBe('clear');
  });

  test('describes common weather codes', () => {
    expect(describeWeatherCode(0)).toBe('Clear sky');
    expect(describeWeatherCode(3)).toBe('Overcast');
    expect(describeWeatherCode(63)).toBe('Rain');
    expect(describeWeatherCode(75)).toBe('Heavy snow');
    expect(describeWeatherCode(95)).toBe('Thunderstorm');
  });

  test('every location has live-weather coordinates', () => {
    for (const loc of LOCATIONS) {
      const place = LOCATION_WEATHER_PLACES[loc.id];
      expect(place).toBeDefined();
      expect(place.name.length).toBeGreaterThan(0);
      expect(place.lat).toBeGreaterThanOrEqual(-90);
      expect(place.lat).toBeLessThanOrEqual(90);
      expect(place.lon).toBeGreaterThanOrEqual(-180);
      expect(place.lon).toBeLessThanOrEqual(180);
    }
    expect(Object.keys(LOCATION_WEATHER_PLACES).length).toBe(LOCATIONS.length);
  });
});
