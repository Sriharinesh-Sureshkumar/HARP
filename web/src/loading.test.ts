import { expect, it } from "vitest";

import { readLoading } from "./loading";

it("sends only the boxes that were filled in", () => {
  expect(readLoading({}, false)).toEqual({});
  expect(readLoading({ swell_percent: " 40 ", bucket_m3: "" }, false)).toEqual({ swell_percent: 40 });
});
it("sends the time for each pass or the whole loading time, never both", () => {
  const text = { pass_seconds: "40", load_seconds: "200" };
  expect(readLoading(text, false)).toEqual({ pass_seconds: 40 });
  expect(readLoading(text, true)).toEqual({ load_seconds: 200 });
});
it("stops at something that is not a number, but ignores a hidden box", () => {
  expect(readLoading({ swell_percent: "lots" }, false)).toBeUndefined();
  expect(readLoading({ load_seconds: "soon" }, false)).toEqual({});
});
