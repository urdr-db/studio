// Finds the places in one document's source, away from the page, so that
// a slow regular expression can be stopped.
import { matchesIn, type FindQuery, type Match } from "./replaceFind";

onmessage = (e: MessageEvent<{ id: number; text: string; query: FindQuery; most: number }>) => {
  const { id, text, query, most } = e.data;
  let matches: Match[] = [];
  let error: string | undefined;
  try {
    matches = matchesIn(text, query, most);
  } catch (x) {
    error = x instanceof Error ? x.message : String(x);
  }
  postMessage({ id, matches, error });
};
