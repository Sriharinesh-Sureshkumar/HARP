import { afterEach, expect, it, vi } from "vitest";

import { keepLooks, readLooks } from "./looks";

const box = () => {
  const kept = new Map<string, string>();
  return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
};
afterEach(() => vi.unstubAllGlobals());

it("keeps names and colours for each map", () => {
  vi.stubGlobal("localStorage", box());
  keepLooks("one", { "s:1": { name: "Big Joe", colour: "#ff0000" } });
  expect(readLooks("one")).toEqual({ "s:1": { name: "Big Joe", colour: "#ff0000" } });
  expect(readLooks("two")).toEqual({});
  keepLooks("one", {});
  expect(readLooks("one")).toEqual({});
});
it("ignores what is damaged", () => {
  const store = box();
  vi.stubGlobal("localStorage", store);
  store.setItem("harp trucks: one", '{"a":{"name":5,"colour":"url(x)"},"b":3}');
  expect(readLooks("one")).toEqual({ a: {} });
  store.setItem("harp trucks: one", "not json");
  expect(readLooks("one")).toEqual({});
});
it("works without storage", () => {
  vi.stubGlobal("localStorage", { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); } });
  expect(readLooks("one")).toEqual({});
  expect(() => keepLooks("one", { a: {} })).not.toThrow();
});
