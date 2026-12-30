import { Problem, type MapFile } from "./api";

const MOST_BYTES = 5_000_000; // the server's own limit

/** Reads the chosen files, or throws a Problem that says what to change. */
export async function readFiles(files: File[]): Promise<MapFile[]> {
  const wrong = files.filter((file) => !/\.(json|csv)$/i.test(file.name));
  if (wrong.length)
    throw new Problem(
      wrong.map((file) =>
        /\.xlsx?$/i.test(file.name)
          ? `“${file.name}” is an Excel workbook. In Excel, save it as “CSV UTF-8” and open that file.`
          : `“${file.name}” is not a .csv or .json file.`,
      ),
    );
  if (files.reduce((sum, file) => sum + file.size, 0) > MOST_BYTES) throw new Problem(["That is too big. The limit is 5 MB."]);
  return Promise.all(
    files.map(async (file) => {
      try {
        // "fatal" refuses broken letters. Without it they would silently become question marks.
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        return { name: file.name, text };
      } catch {
        throw new Problem([`“${file.name}” could not be read as text. In Excel, save it as “CSV UTF-8”.`]);
      }
    }),
  );
}
