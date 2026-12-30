// Keeps the names and colours of trucks in this browser, separately for each map.

import type { Looks } from "./playback";

const key = (map: string) => `harp trucks: ${map}`;

export function readLooks(map: string): Looks {
  try {
    const found: unknown = JSON.parse(localStorage.getItem(key(map)) ?? "{}");
    if (!found || typeof found !== "object") return {};
    const looks: Looks = {};
    for (const [id, look] of Object.entries(found as Record<string, unknown>)) {
      if (!look || typeof look !== "object") continue;
      const { name, colour } = look as Record<string, unknown>;
      looks[id] = {
        ...(typeof name === "string" && { name: name.slice(0, 24) }),
        ...(typeof colour === "string" && /^#[0-9a-f]{6}$/i.test(colour) && { colour }),
      };
    }
    return looks;
  } catch {
    return {}; // storage is switched off, or holds something else
  }
}

export function keepLooks(map: string, looks: Looks): void {
  try {
    if (Object.keys(looks).length) localStorage.setItem(key(map), JSON.stringify(looks));
    else localStorage.removeItem(key(map));
  } catch {
    // They still work until the page is closed.
  }
}
