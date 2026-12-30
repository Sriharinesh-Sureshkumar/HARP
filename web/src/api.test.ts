import { afterEach, expect, it, vi } from "vitest";

import { openMap } from "./api";

afterEach(() => vi.unstubAllGlobals());

it.each([
  [404, '{"detail":"Not Found"}', "older version"],
  [502, "<html>Bad gateway</html>", "error 502"],
  [422, '{"problems":["The map has no roads."]}', "The map has no roads."],
])("explains a %i answer", async (status, body, message) => {
  vi.stubGlobal("fetch", async () => new Response(body, { status }));
  await expect(openMap([])).rejects.toThrow(message);
});
