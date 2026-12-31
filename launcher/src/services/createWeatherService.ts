import type { SettingsStore, TemperatureUnit, WeatherLocation } from "../contracts/preferences";
import type { WeatherPlatform, WeatherService, WeatherSnapshot } from "../contracts/status";
import type { Store } from "../shared/state/createStore";
import { equalRecord } from "../shared/state/equalRecord";

import type { CachedWeather } from "./weather/readings";
import {
  cachedWeather,
  currentSolarDay,
  finiteNumber,
  locationCoordinates,
  MAX_AGE_MS,
  nextSunEvent,
  parseSolar,
  record,
  solarPhase,
  text,
} from "./weather/readings";

const CACHE_KEY = "aerotizen.weather.v2";
const FORECAST_FIELDS =
  "&current=temperature_2m,weather_code,is_day&daily=sunrise,sunset,temperature_2m_max,temperature_2m_min";
const REFRESH_INTERVAL_MS = 20 * 60 * 1000;

// Free IP location services, tried in order until one answers. ipapi.co now often answers
// browsers with a bot check instead of JSON, so automatic weather needs a fallback.
const numeric = (value: unknown) => (typeof value === "string" && value.trim() ? Number(value) : value);
const IP_LOCATIONS: readonly { url: string; read: (data: Record<string, unknown>) => unknown }[] = [
  { url: "https://ipapi.co/json/", read: (data) => data },
  {
    url: "https://get.geojs.io/v1/ip/geo.json",
    // GeoJS sends coordinates as strings.
    read: (data) => ({ ...data, latitude: numeric(data.latitude), longitude: numeric(data.longitude) }),
  },
  {
    url: "https://ipwho.is/",
    read: (data) => (data.success === false ? null : { ...data, timezone: record(data.timezone)?.id ?? data.timezone }),
  },
];

const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/";
// The internet address only gives an approximate position, so accept a city this many degrees away.
const SAME_CITY_DEGREES = 0.5;
// Names under "zh" are sometimes in Traditional characters. "zh-CN" is Simplified but covers fewer cities.
const SIMPLIFIED_CHINESE = "zh-CN";
const HAN = /[\u4e00-\u9fff]/;
const NAME_RETRY_MS = 30 * 1000;

// Open-Meteo returns English names for unsupported codes such as Swiss German and Bokmål.
const GEOCODING_LANGUAGES: Readonly<Record<string, string>> = { gsw: "de", nb: "no" };

const geocodingLanguage = (language: string) => {
  const code = language.split("-")[0] ?? language;
  return GEOCODING_LANGUAGES[code] ?? code;
};

type Coordinates = Pick<WeatherLocation, "latitude" | "longitude">;

const isNear = (left: Coordinates, right: Coordinates) =>
  Math.abs(left.latitude - right.latitude) <= SAME_CITY_DEGREES &&
  Math.abs(left.longitude - right.longitude) <= SAME_CITY_DEGREES;

const closestTo = (target: Coordinates, places: readonly WeatherLocation[]) => {
  const distance = (place: Coordinates) =>
    Math.hypot(place.latitude - target.latitude, place.longitude - target.longitude);
  return [...places].sort((left, right) => distance(left) - distance(right))[0];
};

const geocodedLocation = (value: unknown): WeatherLocation | null => {
  const geo = record(value);
  const coordinates = locationCoordinates(value);
  if (!geo || !coordinates || typeof geo.name !== "string" || !geo.name.trim()) {
    return null;
  }
  const parts = [geo.name];
  for (const part of [geo.admin2, geo.admin1, geo.country]) {
    if (typeof part === "string" && part && !parts.includes(part)) {
      parts.push(part);
    }
  }
  return {
    ...(finiteNumber(geo.id) ? { id: geo.id } : {}),
    name: geo.name,
    label: parts.join(", "),
    ...coordinates,
    country_code: typeof geo.country_code === "string" ? geo.country_code : "",
    ...(typeof geo.timezone === "string" && geo.timezone ? { timezone: geo.timezone } : {}),
  };
};

interface WeatherOptions {
  readonly fetch: boolean;
  readonly geo: WeatherLocation | null;
  readonly language: string;
  readonly showLocation: boolean;
  readonly source: string;
  readonly unit: TemperatureUnit;
  readonly visible: boolean;
  readonly wallpaper: boolean;
}

export const createWeatherService = ({
  platform,
  settings,
  clock,
  language,
  storage,
  now,
  timers,
}: {
  platform: WeatherPlatform;
  settings: Pick<SettingsStore, "getSnapshot" | "subscribe">;
  clock: Store<number>;
  language: () => string;
  storage: Pick<Storage, "getItem" | "setItem">;
  now: () => number;
  timers: Pick<Window, "setInterval" | "clearInterval">;
}): WeatherService => {
  const listeners = new Set<() => void>();
  const automaticRequests = new Set<() => void>();
  const searchRequests = new Set<() => void>();
  const nameRequests = new Set<() => void>();
  const unsubscribers: (() => void)[] = [];
  let reading: CachedWeather | null = null;
  let snapshot: WeatherSnapshot | undefined;
  let publishedSnapshot: WeatherSnapshot | undefined;
  let generation = 0;
  let started = false;
  let disposed = false;
  let interval: number | undefined;
  let requestOptions: WeatherOptions | undefined;
  let nameRequest: { key: string; at: number } | undefined;
  let lastRefresh: { options: WeatherOptions; at: number } | undefined;

  const options = (): WeatherOptions => {
    const values = settings.getSnapshot();
    const location = values.weatherLocation;
    const geo =
      locationCoordinates(location) && typeof location?.name === "string" && location.name.trim() ? location : null;
    return {
      unit: values.tempUnit === "F" ? "F" : "C",
      geo,
      language: geocodingLanguage(language()),
      source: geo ? JSON.stringify([geo.latitude, geo.longitude, geo.name, geo.country_code]) : "auto",
      visible: values.showWeather !== false,
      wallpaper: values.weatherPhoto === true,
      fetch: values.showWeather !== false || values.weatherPhoto === true,
      showLocation: values.weatherShowLocation !== false,
    };
  };
  const sameRequest = (left: WeatherOptions | undefined, right: WeatherOptions) =>
    left?.source === right.source && left.unit === right.unit;
  const validReading = (opt: WeatherOptions) =>
    reading && reading.source === opt.source && now() >= reading.at && now() - reading.at <= MAX_AGE_MS
      ? reading
      : null;
  const getSnapshot = (): WeatherSnapshot => {
    const opt = options();
    const current = validReading(opt);
    const inUnit = (value: number | undefined) => {
      if (value === undefined || !current) {
        return null;
      }
      if (current.unit === opt.unit) {
        return value;
      }
      return opt.unit === "F" ? (value * 9) / 5 + 32 : ((value - 32) * 5) / 9;
    };
    const day = currentSolarDay(current, now());
    const sun = nextSunEvent(current, now());
    const next = {
      temperature: inUnit(current?.temp),
      high: inUnit(day?.high),
      low: inUnit(day?.low),
      nextSun: sun?.kind ?? null,
      nextSunAt: sun?.at ?? null,
      city: current?.city ?? "",
      cityLabel: current?.cityLabel ?? "",
      timeZone: current?.zone ?? "",
      code: current?.code ?? null,
      visible: Boolean(current && opt.visible),
      showLocation: opt.showLocation,
    };
    if (!snapshot || !equalRecord(snapshot, next)) {
      snapshot = Object.freeze(next);
    }
    return snapshot;
  };
  const publish = (readingChanged = false) => {
    if (disposed) {
      return;
    }
    const next = getSnapshot();
    if (next !== publishedSnapshot || readingChanged) {
      publishedSnapshot = next;
      [...listeners].forEach((listener) => listener());
    }
  };
  const requestJSON = (url: string, done: (data: unknown) => void, pending: Set<() => void>) => {
    let finished = false;
    let abort = () => {};
    const cancel = () => {
      if (!finished) {
        finished = true;
        pending.delete(cancel);
        abort();
      }
    };
    pending.add(cancel);
    abort = platform.requestJSON(url, (data) => {
      if (!finished && !disposed) {
        finished = true;
        pending.delete(cancel);
        done(data);
      }
    });
    // A platform callback can finish synchronously or dispose the service before returning.
    if (finished) {
      abort();
    }
    return cancel;
  };
  const saveReading = (next: CachedWeather) => {
    reading = Object.freeze(next);
    try {
      storage.setItem(CACHE_KEY, JSON.stringify(reading));
    } catch {
      // Weather remains usable when app storage is blocked or full.
    }
    publish(true);
  };
  const cancelNames = () => {
    nameRequest = undefined;
    [...nameRequests].forEach((cancel) => cancel());
  };
  // Asks for a name again on a later clock tick when the last request failed.
  const requestName = (
    path: string,
    nameLanguage: string,
    place: CachedWeather["place"],
    done: (data: Record<string, unknown>, current: CachedWeather) => void,
  ) => {
    const { language: requestedLanguage, source } = options();
    const key = source + nameLanguage + path;
    const time = now();
    if (nameRequest?.key === key && time >= nameRequest.at && time - nameRequest.at < NAME_RETRY_MS) {
      return;
    }
    cancelNames();
    nameRequest = { key, at: time };
    requestJSON(
      GEOCODING_URL + path + "&language=" + nameLanguage + "&format=json",
      (value) => {
        const data = record(value);
        const opt = options();
        const current = validReading(opt);
        if (data && !data.error && opt.language === requestedLanguage && current && current.place === place) {
          done(data, current);
        }
      },
      nameRequests,
    );
  };
  // Keeps the name found under "zh" on screen until this answers.
  const simplifyCity = (id: number, place: CachedWeather["place"]) =>
    requestName("get?id=" + id, SIMPLIFIED_CHINESE, place, (data, current) => {
      const name = text(data.name);
      const { city, cityLabel } = current;
      saveReading({
        ...current,
        ...(HAN.test(name) ? { city: name, cityLabel: name + cityLabel.slice(city.length) } : {}),
        simplifyId: null,
      });
    });
  // Shows the city in the launcher's language, or by its original name when there is no translation.
  // Only the name is requested, so a language change needs no new location or forecast.
  const translateCity = () => {
    const opt = options();
    const place = validReading(opt)?.place;
    if (disposed || !started || !opt.fetch || !reading || !place) {
      return;
    }
    if (reading.cityLanguage === opt.language && reading.simplifyId === null) {
      return;
    }
    // Location services already answer in English.
    if (opt.language === "en" && place.id === undefined) {
      cancelNames();
      saveReading({ ...reading, city: place.name, cityLabel: "", cityLanguage: "en", simplifyId: null });
      return;
    }
    const { simplifyId } = reading;
    if (reading.cityLanguage === opt.language && simplifyId !== null) {
      simplifyCity(simplifyId, place);
      return;
    }
    requestName(
      place.id === undefined ? "search?name=" + encodeURIComponent(place.name) + "&count=10" : "get?id=" + place.id,
      opt.language,
      place,
      (data, current) => {
        const results: readonly unknown[] = Array.isArray(data.results) ? data.results : [data];
        const nearby = results
          .map(geocodedLocation)
          .filter((location): location is WeatherLocation => location !== null && isNear(location, place));
        // A saved city has exact coordinates. Near an automatic one, the closest result can be a park or an airport,
        // so take the first, which is the best known.
        const match = opt.geo ? closestTo(place, nearby) : nearby[0];
        saveReading({
          ...current,
          city: match?.name ?? place.name,
          cityLabel: match?.label ?? "",
          cityLanguage: opt.language,
          simplifyId: opt.language === "zh" ? (match?.id ?? null) : null,
        });
        translateCity();
      },
    );
  };
  const cancelAutomatic = () => {
    if (automaticRequests.size) {
      lastRefresh = undefined;
    }
    generation++;
    [...automaticRequests].forEach((cancel) => cancel());
  };
  const stopTimer = () => {
    if (interval !== undefined) {
      timers.clearInterval(interval);
      interval = undefined;
    }
  };
  const refresh = () => {
    if (disposed || !started) {
      return;
    }
    cancelAutomatic();
    const version = generation;
    const opt = options();
    previousOptions = opt;
    publish();
    if (!opt.fetch || disposed) {
      stopTimer();
      return;
    }
    requestOptions = opt;
    lastRefresh = { options: opt, at: now() };
    const current = () => {
      const next = options();
      return !disposed && next.fetch && version === generation && sameRequest(next, opt);
    };
    const forecast = (value: unknown) => {
      const coordinates = locationCoordinates(value);
      const geo = record(value);
      if (!current() || !coordinates || !geo) {
        return;
      }
      const url =
        "https://api.open-meteo.com/v1/forecast?latitude=" +
        coordinates.latitude +
        "&longitude=" +
        coordinates.longitude +
        FORECAST_FIELDS +
        "&timezone=auto&timeformat=unixtime&forecast_days=2" +
        (opt.unit === "F" ? "&temperature_unit=fahrenheit" : "");
      requestJSON(
        url,
        (data) => {
          const forecastData = record(data);
          const conditions = record(forecastData?.current);
          if (
            !current() ||
            !forecastData ||
            forecastData.error ||
            !conditions ||
            !finiteNumber(conditions.temperature_2m) ||
            !finiteNumber(conditions.weather_code)
          ) {
            return;
          }
          const name = text(geo.name) || text(geo.city);
          const found = { ...(finiteNumber(geo.id) ? { id: geo.id } : {}), name, ...coordinates };
          const known = reading?.source === opt.source && reading.place;
          const named = known && known.name === name && known.id === found.id && isNear(known, found) ? reading : null;
          saveReading({
            temp: conditions.temperature_2m,
            code: conditions.weather_code,
            city: named?.city ?? name,
            cityLabel: named?.cityLabel ?? "",
            cityLanguage: named?.cityLanguage ?? "",
            simplifyId: named?.simplifyId ?? null,
            place: named?.place ?? (name ? Object.freeze(found) : null),
            // ipapi and Open-Meteo geocoding both report an IANA zone as `timezone`.
            zone: text(geo.timezone),
            day: conditions.is_day,
            solar: parseSolar(forecastData.daily),
            unit: opt.unit,
            source: opt.source,
            at: now(),
          });
          translateCity();
        },
        automaticRequests,
      );
    };
    const locate = (index: number) => {
      const service = IP_LOCATIONS[index];
      if (!service) {
        return;
      }
      requestJSON(
        service.url,
        (data) => {
          if (!current()) {
            return;
          }
          const found = record(data);
          const geo = found ? service.read(found) : null;
          if (locationCoordinates(geo)) {
            forecast(geo);
          } else {
            locate(index + 1);
          }
        },
        automaticRequests,
      );
    };
    if (opt.geo) {
      forecast(opt.geo);
    } else {
      locate(0);
    }
  };
  let previousOptions = options();
  const reconcile = () => {
    if (disposed || !started) {
      return;
    }
    const opt = options();
    const requestChanged = !sameRequest(previousOptions, opt);
    previousOptions = opt;
    if (!opt.fetch) {
      stopTimer();
      cancelAutomatic();
      cancelNames();
    }
    publish();
    if (!opt.fetch) {
      return;
    }
    translateCity();
    const time = now();
    const pending = automaticRequests.size && sameRequest(requestOptions, opt);
    const needsSolar = opt.wallpaper && (!validReading(opt) || !solarPhase(reading, time));
    const retryDue =
      !lastRefresh ||
      !sameRequest(lastRefresh.options, opt) ||
      time < lastRefresh.at ||
      time - lastRefresh.at >= REFRESH_INTERVAL_MS;
    const cached = validReading(opt);
    // Weather saved by an older version lacks the original city name, so it needs one refresh to translate it.
    const unnamed = cached && !cached.place && opt.language !== "en" && retryDue;
    const stale =
      interval === undefined && (!cached || cached.unit !== opt.unit || time - cached.at >= REFRESH_INTERVAL_MS);
    if (!pending && (requestChanged || stale || unnamed || needsSolar) && (!opt.wallpaper || retryDue)) {
      refresh();
    }
    if (!disposed && interval === undefined) {
      interval = timers.setInterval(refresh, REFRESH_INTERVAL_MS);
    }
  };
  return {
    getSnapshot,
    subscribe(listener) {
      if (disposed) {
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    currentReading: () => validReading(options()),
    solarPhase,
    refresh,
    searchLocations(query, done) {
      if (disposed) {
        return () => undefined;
      }
      const text = query.trim();
      if (text.length < 2) {
        done([]);
        return () => undefined;
      }
      return requestJSON(
        GEOCODING_URL +
          "search?name=" +
          encodeURIComponent(text) +
          "&count=5&language=" +
          options().language +
          "&format=json",
        (value) => {
          const data = record(value);
          if (!data || data.error || (data.results && !Array.isArray(data.results))) {
            done(null);
            return;
          }
          const results = Array.isArray(data.results) ? data.results : [];
          const locations: WeatherLocation[] = [];
          for (const value of results) {
            const location = geocodedLocation(value);
            if (location) {
              locations.push(location);
            }
          }
          done(locations);
        },
        searchRequests,
      );
    },
    start() {
      if (disposed || started) {
        return;
      }
      started = true;
      try {
        reading = cachedWeather(JSON.parse(storage.getItem(CACHE_KEY) || "null") as unknown);
      } catch {
        reading = null;
      }
      unsubscribers.push(
        settings.subscribe(reconcile),
        clock.subscribe(() => {
          publish();
          // Tries again when the last lookup failed.
          translateCity();
        }),
      );
      reconcile();
    },
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      stopTimer();
      cancelAutomatic();
      cancelNames();
      [...searchRequests].forEach((cancel) => cancel());
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      listeners.clear();
    },
  };
};
