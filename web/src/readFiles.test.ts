import { expect, it } from "vitest";

import { readFiles } from "./readFiles";

it("reads text and drops Excel's invisible mark", async () => {
  const file = new File([new Uint8Array([0xef, 0xbb, 0xbf]), "road,x\nपथ,1"], "Roads.CSV");
  expect(await readFiles([file])).toEqual([{ name: "Roads.CSV", text: "road,x\nपथ,1" }]);
});

it.each([
  ["mine.xlsx", ["x"], "Excel workbook"],
  ["mine.dxf", ["x"], "not a .csv or .json file"],
  ["old.csv", [new Uint8Array([0x72, 0xe9, 0x2c])], "CSV UTF-8"],
  ["big.csv", ["x".repeat(5_000_001)], "too big"],
])("explains why %s cannot be read", async (name, parts, message) => {
  await expect(readFiles([new File(parts as BlobPart[], name)])).rejects.toThrow(message);
});
