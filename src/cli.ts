/* cli.ts — ganttgen command line. */
import { readFileSync, writeFileSync } from "node:fs";
import { parsePlan, scheduleWarnings, ParseError } from "./parse.ts";
import { computeGeometry } from "./layout.ts";
import { renderSvg, summarise } from "./svg.ts";
import { THEMES } from "./layout.ts";

export const VERSION = "1.0.0";

const usage = `ganttgen ${VERSION} — text to Gantt SVG

usage:
  ganttgen [plan.txt] [--out chart.svg] [--theme light|dark|print] [options]
  cat plan.txt | ganttgen --out chart.svg
  ganttgen -h | --help

plan format, one task per line:
  Design  | 2026-01-05 | 2026-01-12
  Build   | 2026-01-08 | 2026-01-20 | after:Design, Review
  Launch  | 2026-01-22 |            | !milestone

options:
  --out FILE     write the SVG here (default: stdout)
  --theme NAME   light (default), dark, print
  --title TEXT   title rendered in the chart
  --day-width N  pixels per day (default 26)
  --row-height N pixels per row (default 30)
  --no-weekends  do not shade Saturday and Sunday
  --no-grid      do not draw the day grid
  --json         print a summary instead of the SVG
  --check        validate the plan and report scheduling warnings

exit codes: 0 ok, 1 runtime error, 2 usage error
`;

export function render(planText: string, args: string[] = []): { svg: string; code: number } {
  if (args.includes("-h") || args.includes("--help")) {
    return { svg: usage, code: 2 };
  }

  const flag = (name: string): string | undefined => {
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const has = (name: string): boolean => args.includes(name);

  let plan: string;
  const positional = args.filter((arg, index) => {
    if (arg.startsWith("--")) {
      // skip the value that belongs to a flag
      return !["--out", "--theme", "--title", "--day-width", "--row-height"].includes(
        args[index - 1] ?? "",
      ) && index === 0;
    }
    return true;
  });
  const file = positional.find((arg) => !arg.startsWith("-"));

  try {
    if (planText && planText.trim()) {
      plan = planText; // the caller already has the text (tests, libraries)
    } else if (file) {
      plan = readFileSync(file, "utf8");
    } else if (!process.stdin.isTTY) {
      plan = readFileSync(0, "utf8");
    } else {
      return { svg: usage, code: 2 };
    }
  } catch (error) {
    return { svg: `ganttgen: ${(error as Error).message}\n`, code: 1 };
  }

  if (!plan.trim()) {
    return { svg: "ganttgen: the plan is empty\n", code: 1 };
  }

  let tasks;
  try {
    tasks = parsePlan(plan);
  } catch (error) {
    if (error instanceof ParseError) {
      return { svg: `ganttgen: ${error.message}\n`, code: 1 };
    }
    return { svg: `ganttgen: ${(error as Error).message}\n`, code: 1 };
  }

  const warnings = scheduleWarnings(tasks);
  if (has("--check")) {
    const lines = [`ganttgen: ${tasks.length} task(s) parsed`];
    for (const warning of warnings) lines.push(`warning: ${warning}`);
    if (!warnings.length) lines.push("no scheduling warnings");
    return { svg: lines.join("\n") + "\n", code: 0 };
  }

  const options = {
    theme: flag("--theme") ?? "light",
    title: flag("--title") ?? "Gantt chart",
    dayWidth: flag("--day-width") ? Number(flag("--day-width")) : undefined,
    rowHeight: flag("--row-height") ? Number(flag("--row-height")) : undefined,
    showWeekends: !has("--no-weekends"),
    showGrid: !has("--no-grid"),
  };
  if (!(options.theme in THEMES)) {
    return { svg: `ganttgen: unknown theme '${options.theme}'\n`, code: 2 };
  }

  const svg = renderSvg(tasks, options);
  if (has("--json")) {
    const geometry = computeGeometry(tasks, options);
    return {
      svg: JSON.stringify({ ...summarise(tasks, geometry), warnings }, null, 2) + "\n",
      code: 0,
    };
  }

  const out = flag("--out");
  if (out) {
    try {
      writeFileSync(out, svg, "utf8");
    } catch (error) {
      return { svg: `ganttgen: cannot write ${out}: ${(error as Error).message}\n`, code: 1 };
    }
    return { svg: `wrote ${out} (${svg.length} bytes)\n`, code: 0 };
  }
  return { svg: svg + "\n", code: 0 };
}

if (import.meta.main) {
  // the plan comes from a file or stdin; the arguments are only options
  const { svg, code } = render("", process.argv.slice(2));
  process.stdout.write(svg);
  process.exit(code);
}
