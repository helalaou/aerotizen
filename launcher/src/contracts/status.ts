import type { Store } from "../shared/state/createStore";

import type { SettingsValues, WeatherLocation } from "./preferences";

export type ClockLayout = "compact" | SettingsValues["aeroClockStyle"];

export type SolarPhase = "" | "day" | "sunset" | "night";

export type SunEvent = "sunrise" | "sunset";

export interface SolarDay {
  readonly high?: number;
  readonly low?: number;
  readonly sunrise: number;
  readonly sunset: number;
}

export interface WeatherReading {
  readonly at: number;
  readonly code: number;
  readonly solar?: readonly SolarDay[];
}

export interface WeatherPhotoSource {
  currentReading(): WeatherReading | null;
  solarPhase(reading: WeatherReading | null, now: number): SolarPhase;
  subscribe(listener: () => void): () => void;
}

export interface WeatherSnapshot {
  // Settings can show the resolved city even when the Home widget or city label is hidden.
  readonly city: string;
  // The city with its region and country, or "" when only the name is known.
  readonly cityLabel: string;
  readonly code: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly nextSun: SunEvent | null;
  readonly nextSunAt: number | null;
  readonly showLocation: boolean;
  readonly temperature: number | null;
  // IANA time zone of the weather location, or "" when unknown.
  readonly timeZone: string;
  readonly visible: boolean;
}

export interface WeatherPlatform {
  requestJSON(url: string, done: (data: unknown) => void): () => void;
}

export interface WeatherService extends Store<WeatherSnapshot>, WeatherPhotoSource {
  dispose(): void;
  refresh(): void;
  searchLocations(query: string, done: (results: WeatherLocation[] | null) => void): () => void;
  start(): void;
}

export interface NetworkSnapshot {
  readonly kind: "ethernet" | "wifi" | "offline" | "unknown";
  readonly strength: number | null;
  readonly visible: boolean;
}

export type NetworkReading = Readonly<Omit<NetworkSnapshot, "visible">>;

export interface NetworkPlatform {
  read(done: (reading: NetworkReading) => void): () => void;
  subscribe(listener: () => void): () => void;
}

export interface NetworkService extends Store<NetworkSnapshot> {
  dispose(): void;
  refresh(): void;
  start(): void;
}

export interface ConnectionTestRequest {
  // Sent to the server when present; progress then counts the bytes sent.
  readonly body?: ArrayBuffer;
  done(succeeded: boolean): void;
  progress?(movedBytes: number): void;
  readonly timeoutMs: number;
  readonly url: string;
}

export interface ConnectionTestPlatform {
  // What the TV already knows, without sending anything; null when it cannot say.
  readInternet(): boolean | null;
  request(request: ConnectionTestRequest): () => void;
}

export interface ConnectionTestSnapshot {
  readonly downloadMbps: number | null;
  readonly internet: "checking" | "online" | "offline" | "unknown";
  readonly measuring: "download" | "upload" | null;
  readonly serversUnavailable?: true;
  readonly uploadMbps: number | null;
}

export interface ConnectionTest extends Store<ConnectionTestSnapshot> {
  // Shows the TV's own answer; only start() sends requests.
  readTv(): void;
  start(): void;
  stop(): void;
}

export interface StatusStores {
  readonly network: Store<NetworkSnapshot>;
  readonly time: Store<number>;
  readonly weather: Store<WeatherSnapshot>;
}
