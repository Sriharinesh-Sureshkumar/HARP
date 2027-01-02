// Online the server is small and slow. The answers for the usual setup are therefore saved with the website
// (tools/save_usual.py makes them), and other shifts play fewer random shifts.
import { ONLINE_SHIFTS } from "./fleet";
import questions from "./usual/questions.json";

const answers = import.meta.glob<string>("./usual/answers/*.json", { query: "?url", import: "default", eager: true });

/** The same text for the same question, in whatever order its parts were written. */
const sorted = (value: unknown) =>
  JSON.stringify(value, (_, part) => part && typeof part === "object" && !Array.isArray(part)
    ? Object.fromEntries(Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1))) : part);

const saved = new Map(Object.entries(questions).map(([name, { path, question }]) => [path + sorted(question), answers[`./usual/answers/${name}.json`]]));

/** Where the saved answer to this question is. Undefined: ask the server. */
export function usualAnswer(path: string, question: object): string | undefined {
  if ("map" in question && question.map) return undefined; // the user's own map
  return saved.get(path + sorted(question));
}

/** A shift question as the online server should get it: with the number of random shifts, if none was typed. */
export function onlineQuestion<T extends object>(question: T): T {
  if (!("hauls" in question) || "shifts" in question) return question;
  const kept = "show" in question && typeof question.show === "number" ? question.show + 1 : 0; // a shift by its number must be played
  return { ...question, shifts: Math.max(ONLINE_SHIFTS, kept) };
}
