import type { OntologyResolver } from "../src/types.js";

export type FakeOntology = Record<
  string, // objectType
  Record<string, Record<string, unknown>> // primaryKey -> record
>;

export function makeResolver(ontology: FakeOntology): OntologyResolver & {
  calls: { getObjectProperty: number; searchObjects: number };
} {
  const calls = { getObjectProperty: 0, searchObjects: 0 };
  return {
    calls,
    getObjectProperty(objectType, primaryKey, property) {
      calls.getObjectProperty++;
      const pk = String(primaryKey);
      const rec = ontology[objectType]?.[pk];
      return rec ? rec[property] : undefined;
    },
    searchObjects(objectType, filter, property) {
      calls.searchObjects++;
      const table = ontology[objectType] ?? {};
      const matches: unknown[] = [];
      for (const rec of Object.values(table)) {
        let ok = true;
        for (const [k, v] of Object.entries(filter)) {
          const recVal = rec[k];
          if (Array.isArray(recVal)) {
            if (!recVal.includes(v)) {
              ok = false;
              break;
            }
          } else if (recVal !== v) {
            ok = false;
            break;
          }
        }
        if (ok) matches.push(rec[property]);
      }
      return matches;
    },
  };
}