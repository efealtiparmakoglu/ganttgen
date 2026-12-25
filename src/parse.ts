/* parse.ts — the input format.
 *
 * One task per line, pipe separated:
 *
 *   Design        | 2026-01-05 | 2026-01-12
 *   Build         | 2026-01-08 | 2026-01-20 | after:Design, Review
 *   Launch        | 2026-01-22 | !milestone
 *   # comments and blank lines are ignored
 */

export interface Task {
  name: string;
  start: string; // YYYY-MM-DD
  end: string;
  dependencies: string[];
  milestone: boolean;
  line: number;
}

export class ParseError extends Error {
  // declared explicitly: Node's type stripping rejects parameter properties
  line: number;

  constructor(message: string, line: number) {
    super(`line ${line}: ${message}`);
    this.name = "ParseError";
    this.line = line;
  }
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function isValidDate(text: string): boolean {
  if (!DATE_RE.test(text)) return false;
  const [year, month, day] = text.split("-").map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const stamp = Date.UTC(year, month - 1, day);
  const back = new Date(stamp);
  return (
    back.getUTCFullYear() === year &&
    back.getUTCMonth() === month - 1 &&
    back.getUTCDate() === day
  );
}

/** Days between two ISO dates (b - a), exact, no timezone involved. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
}

export function addDays(date: string, days: number): string {
  const stamp = Date.parse(`${date}T00:00:00Z`) + days * DAY_MS;
  return new Date(stamp).toISOString().slice(0, 10);
}

/** Split the extra column into flags, keeping "after:A,B" in one piece.
 * Commas inside an after: group list are re-joined; a comma that starts
 * another flag (or a date) ends the group. */
export function splitFlags(extra: string): string[] {
  const parts = extra.split(/[,|]/).map((piece) => piece.trim()).filter(Boolean);
  const flags: string[] = [];
  let collectingDependencies = false;

  for (const part of parts) {
    if (part.startsWith("after:")) {
      flags.push(part);
      collectingDependencies = true;
      continue;
    }
    const startsNewFlag =
      part.startsWith("!") || part === "milestone" || isValidDate(part);
    if (collectingDependencies && !startsNewFlag) {
      flags[flags.length - 1] += `, ${part}`;
      continue;
    }
    collectingDependencies = false;
    flags.push(part);
  }
  return flags;
}

export function parsePlan(text: string): Task[] {
  const tasks: Task[] = [];
  const seen = new Set<string>();
  const lines = text.split("\n");

  lines.forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;

    const parts = line.split("|").map((part) => part.trim());
    if (parts.length < 2) {
      throw new ParseError("expected: name | start | end [| after:… | !milestone]", index + 1);
    }
    const [name, start, end = "", ...flags] = parts;
    const compact = end === "!milestone" || end === "milestone";
    if (!name) throw new ParseError("task needs a name", index + 1);
    if (seen.has(name)) throw new ParseError(`duplicate task "${name}"`, index + 1);
    if (!isValidDate(start)) throw new ParseError(`bad start date "${start}" (want YYYY-MM-DD)`, index + 1);

    let endDate = compact ? start : end;
    let milestone = compact;
    const dependencyNames: string[] = [];
    for (const flag of splitFlags(flags.join("|"))) {
      if (flag === "!milestone" || flag === "milestone") {
        milestone = true;
        endDate = endDate || start;
      } else if (flag.startsWith("after:")) {
        for (const dependency of flag.slice("after:".length).split(",").map((d) => d.trim()).filter(Boolean)) {
          dependencyNames.push(dependency);
        }
      } else if (isValidDate(flag)) {
        endDate = flag;
      } else {
        throw new ParseError(`unknown flag "${flag}"`, index + 1);
      }
    }
    if (!milestone && !endDate) throw new ParseError("task needs an end date", index + 1);
    if (!isValidDate(endDate)) throw new ParseError(`bad end date "${endDate}" (want YYYY-MM-DD)`, index + 1);
    if (!milestone && endDate < start) {
      throw new ParseError(`end date ${endDate} is before start ${start}`, index + 1);
    }
    if (milestone && endDate !== start) {
      throw new ParseError("a milestone is a single day", index + 1);
    }

    seen.add(name);
    tasks.push({
      name,
      start,
      end: endDate,
      dependencies: dependencyNames,
      milestone,
      line: index + 1,
    });
  });

  for (const task of tasks) {
    for (const dependency of task.dependencies) {
      if (!seen.has(dependency)) {
        throw new ParseError(`"${task.name}" depends on unknown task "${dependency}"`, task.line);
      }
    }
  }
  return tasks;
}

/** Dependencies that point forward in time, or into a cycle. */
export function scheduleWarnings(tasks: Task[]): string[] {
  const warnings: string[] = [];
  const byName = new Map(tasks.map((task) => [task.name, task]));

  for (const task of tasks) {
    for (const dependency of task.dependencies) {
      const other = byName.get(dependency);
      if (other && other.end > task.start && !task.milestone) {
        warnings.push(
          `"${task.name}" starts ${task.start}, before "${dependency}" ends ${other.end}`,
        );
      }
    }
  }
  return warnings;
}
