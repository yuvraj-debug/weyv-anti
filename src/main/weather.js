'use strict';

/**
 * Weather for the weather widget, from Open-Meteo: free, no account, no key.
 * Fetched here rather than in the page, which may not reach the network.
 * Refreshed every REFRESH_MS while the widget is on, and on demand.
 */

const REFRESH_MS = 20 * 60 * 1000;

let cache = null; // { key, at, value }
let timer = null;
let onChange = () => {};

async function getJson(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Weyv desktop widget' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Places matching what the user typed, for them to pick from. */
async function search(name) {
  const query = String(name || '').trim();
  if (query.length < 2) return [];
  try {
    const json = await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=${encodeURIComponent(query)}`);
    return (json.results || []).map((r) => ({
      name: r.name,
      detail: [r.admin1, r.country].filter(Boolean).join(', '),
      latitude: r.latitude,
      longitude: r.longitude,
    }));
  } catch (error) {
    console.warn('[weather] search failed:', error.message);
    return { error: 'Couldn’t reach the weather service. Check your connection.' };
  }
}

/** Current conditions and five days, in the chosen units. */
async function forecast(place, units, force = false) {
  if (!place || typeof place.latitude !== 'number') return null;
  const key = `${place.latitude},${place.longitude},${units}`;
  if (!force && cache && cache.key === key && Date.now() - cache.at < REFRESH_MS) return cache.value;
  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: 'temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min',
    timezone: 'auto',
    forecast_days: '5',
    temperature_unit: units === 'f' ? 'fahrenheit' : 'celsius',
    wind_speed_unit: units === 'f' ? 'mph' : 'kmh',
  });
  try {
    const json = await getJson(`https://api.open-meteo.com/v1/forecast?${params}`);
    const value = {
      place: place.name,
      units,
      current: {
        temperature: json.current.temperature_2m,
        feelsLike: json.current.apparent_temperature,
        code: json.current.weather_code,
        day: !!json.current.is_day,
        wind: json.current.wind_speed_10m,
      },
      days: json.daily.time.map((date, i) => ({
        date,
        code: json.daily.weather_code[i],
        high: json.daily.temperature_2m_max[i],
        low: json.daily.temperature_2m_min[i],
      })),
      updated: Date.now(),
    };
    cache = { key, at: Date.now(), value };
    return value;
  } catch (error) {
    console.warn('[weather] forecast failed:', error.message);
    // An old forecast beats none while offline.
    return cache && cache.key === key ? { ...cache.value, stale: true } : { error: 'offline' };
  }
}

/** Keep it fresh while the widget is on. `read` returns { place, units }. */
function setActive(active, read) {
  if (active && !timer) {
    const refresh = async () => onChange(await forecast(read().place, read().units));
    timer = setInterval(refresh, REFRESH_MS);
    refresh();
  } else if (!active && timer) {
    clearInterval(timer);
    timer = null;
  }
}

function init(changed) {
  onChange = changed;
}

module.exports = { init, search, forecast, setActive };
