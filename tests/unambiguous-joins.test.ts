/** A Supabase join must name its foreign key when two tables are linked more
 * than once, or the database API refuses the whole request ("Could not embed
 * because more than one relationship was found"). TypeScript can't see this. */
import { describe, test, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    return e.isDirectory() ? files(path) : /\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** How many foreign keys link two tables, in either direction. */
const links = new Map<string, number>();
const pair = (a: string, b: string) => [a, b].sort().join("|");
const schema = readFileSync(join(root, "supabase/schema-snapshot.sql"), "utf8");
for (const [, from, to] of schema.matchAll(/ALTER TABLE ONLY public\.(\w+)\s+ADD CONSTRAINT \w+ FOREIGN KEY \([^)]*\) REFERENCES public\.(\w+)\(/g)) {
  links.set(pair(from, to), (links.get(pair(from, to)) ?? 0) + 1);
}

/** Joins in `source` that don't say which of several links to use. */
function ambiguousJoins(source: string): string[] {
  const found: string[] = [];
  for (const [, table, columns] of source.matchAll(/\.from\("(\w+)"\)\s*\.select\(\s*["`]([^"`]*)["`]/g)) {
    for (const [, joined] of columns.matchAll(/(?:^|[\s,:])(\w+)(?:!inner|!left)?\(/g)) {
      if ((links.get(pair(table, joined)) ?? 0) > 1) found.push(`${table} -> ${joined}`);
    }
  }
  return found;
}

describe("Supabase joins", () => {
  test("the check catches an unnamed join and accepts a named one", () => {
    expect(ambiguousJoins(`.from("estimates").select("id, projects(address)")`)).toEqual(["estimates -> projects"]);
    expect(ambiguousJoins(`.from("estimates").select("id, projects!estimates_project_id_fkey(address)")`)).toEqual([]);
  });

  test("every join between tables linked more than once names its key", () => {
    const bad = ["app", "components", "lib"].flatMap(files).flatMap((f) => ambiguousJoins(readFileSync(join(root, f), "utf8")).map((j) => `${f}: ${j}`));
    expect(bad).toEqual([]);
  });
});
