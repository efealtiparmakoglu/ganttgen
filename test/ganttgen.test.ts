import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, unlinkSync } from "node:fs";

import { addDays, daysBetween, isValidDate, parsePlan, scheduleWarnings, splitFlags, ParseError } from "../src/parse.ts";
import { assignRows, computeGeometry, dependencyArrows, placeTasks, THEMES } from "../src/layout.ts";
import { escapeXml, renderSvg, summarise } from "../src/svg.ts";
import { render } from "../src/cli.ts";

const PLAN = `
# launch plan
Design   | 2026-01-05 | 2026-01-12
Review   | 2026-01-12 | 2026-01-16 | after:Design
Build    | 2026-01-14 | 2026-01-28 | after:Design, Review
Test     | 2026-01-28 | 2026-02-04 | after:Build
Launch   | 2026-02-06 |              | !milestone
`;

test("date helpers", () => {
  assert.equal(isValidDate("2026-01-05"), true);
  assert.equal(isValidDate("2026-02-30"), false);
  assert.equal(isValidDate("2026-13-01"), false);
  assert.equal(isValidDate("5 Jan 2026"), false);
  assert.equal(daysBetween("2026-01-01", "2026-01-08"), 7);
  assert.equal(addDays("2026-01-31", 1), "2026-02-01");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
});

test("parses a plan", () => {
  const tasks = parsePlan(PLAN);
  assert.equal(tasks.length, 5);
  assert.equal(tasks[0].name, "Design");
  assert.equal(tasks[0].dependencies.length, 0);
  assert.deepEqual(tasks[2].dependencies, ["Design", "Review"]);
  assert.equal(tasks[4].milestone, true);
  assert.equal(tasks[4].end, "2026-02-06", "a milestone ends where it starts");
});

test("comments and blank lines are skipped", () => {
  const tasks = parsePlan("# header\n\nDesign | 2026-01-05 | 2026-01-12\n\n");
  assert.equal(tasks.length, 1);
});

test("flag splitting keeps after: groups together", () => {
  assert.deepEqual(splitFlags("after:Design, Review"), ["after:Design, Review"]);
  assert.deepEqual(splitFlags("after:A, !milestone"), ["after:A", "!milestone"]);
  assert.deepEqual(splitFlags(""), []);
});

test("rejects malformed input", () => {
  const cases = [
    "Design",
    "Design | not-a-date | 2026-01-12",
    "Design | 2026-01-12 | 2026-01-05",
    "Design | 2026-01-05 | 2026-01-12 | nonsense",
    "Design | 2026-01-05 | 2026-01-12\nDesign | 2026-01-06 | 2026-01-07",
    "Build | 2026-01-06 | 2026-01-07 | after:Missing",
  ];
  for (const text of cases) {
    assert.throws(() => parsePlan(text), ParseError, `should reject: ${text}`);
  }
});

test("milestone must be a single day", () => {
  assert.throws(
    () => parsePlan("Launch | 2026-02-06 | 2026-02-08 | !milestone"),
    ParseError,
  );
});

test("parse errors carry the line number", () => {
  try {
    parsePlan("Design | 2026-01-05 | 2026-01-12\nbroken line");
    assert.fail("should have thrown");
  } catch (error) {
    assert.ok(error instanceof ParseError);
    assert.equal(error.line, 2);
    assert.match(error.message, /^line 2:/);
  }
});

test("scheduling warnings find overlaps", () => {
  const warnings = scheduleWarnings(parsePlan(PLAN));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /"Build" starts 2026-01-14, before "Review" ends 2026-01-16/);
  assert.equal(scheduleWarnings(parsePlan("A | 2026-01-01 | 2026-01-05\nB | 2026-01-06 | 2026-01-09 | after:A")).length, 0);
});

test("rows pack without overlapping bars", () => {
  const tasks = parsePlan(PLAN);
  const rows = assignRows(tasks);
  assert.equal(rows.get("Design"), 0);
  // a bar covers its end day, so Design (ends 01-12) and Review (starts
  // 01-12) do overlap and must land on different rows
  assert.notEqual(rows.get("Review"), rows.get("Design"));
  assert.equal(rows.get("Launch"), 0, "the milestone shares the free row");

  // the real invariant: no row contains two overlapping tasks
  const byRow = new Map<number, ReturnType<typeof parsePlan>>();
  for (const task of tasks) {
    const row = rows.get(task.name)!;
    byRow.set(row, [...(byRow.get(row) ?? []), task]);
  }
  for (const [row, occupants] of byRow) {
    for (let i = 0; i < occupants.length; i++) {
      for (let j = i + 1; j < occupants.length; j++) {
        const a = occupants[i];
        const b = occupants[j];
        const overlap = a.start <= b.end && b.start <= a.end;
        assert.equal(overlap, false, `row ${row}: ${a.name} overlaps ${b.name}`);
      }
    }
  }
});

test("geometry rounds the window to whole weeks", () => {
  const geometry = computeGeometry(parsePlan(PLAN));
  assert.equal(geometry.minDate, "2026-01-04", "rounded back to Sunday");
  assert.equal(geometry.maxDate, "2026-02-07", "rounded forward to Saturday");
  assert.equal(geometry.totalDays, 35);
  assert.equal(geometry.width, geometry.labelWidth + 35 * geometry.dayWidth + 24);
});

test("x positions follow the date", () => {
  const tasks = parsePlan("A | 2026-01-05 | 2026-01-05\nB | 2026-01-12 | 2026-01-12");
  const geometry = computeGeometry(tasks);
  const placed = placeTasks(tasks, geometry);
  const oneDay = placed.find((task) => task.name === "A")!;
  const oneWeek = placed.find((task) => task.name === "B")!;
  assert.equal(oneWeek.x - oneDay.x, 7 * geometry.dayWidth);
  assert.equal(oneDay.width, geometry.dayWidth, "a one-day task is one day wide");
});

test("dependency arrows are drawn with a marker", () => {
  const tasks = parsePlan(PLAN);
  const arrows = dependencyArrows(placeTasks(tasks, computeGeometry(tasks)));
  assert.equal(arrows.length, 4);
  for (const arrow of arrows) {
    assert.match(arrow.path, /^M [\d.]+ [\d.]+ L/, `bad path: ${arrow.path}`);
  }
  // a cross-row dependency must use an elbow, not a straight line
  const buildArrow = arrows.find((arrow) => arrow.to.name === "Build" && arrow.from.name === "Review")!;
  assert.ok(buildArrow.from.row !== buildArrow.to.row);
  assert.equal((buildArrow.path.match(/L /g) ?? []).length, 3, "elbow has three segments");
});

test("svg is well formed and escapes text", () => {
  const tasks = parsePlan('Design & <review> | 2026-01-05 | 2026-01-12');
  const svg = renderSvg(tasks);
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.trimEnd().endsWith("</svg>"));
  assert.equal((svg.match(/<svg /g) ?? []).length, 1);
  assert.ok(svg.includes("&amp;") && svg.includes("&lt;review&gt;"));
  assert.ok(!svg.includes("<review>"), "raw angle brackets must not reach the output");
  assert.equal(escapeXml(`a"b'c&d<e>`), "a&quot;b&apos;c&amp;d&lt;e&gt;");
});

test("milestones render as diamonds with a title", () => {
  const tasks = parsePlan("Launch | 2026-02-06 | | !milestone");
  const svg = renderSvg(tasks);
  assert.ok(svg.includes(THEMES.light.milestone), "milestone colour used");
  assert.ok(/L [\d.]+ [\d.]+ L [\d.]+ [\d.]+ L [\d.]+ [\d.]+ z/.test(svg), "diamond path");
  assert.ok(svg.includes("<title>Launch</title>"));
});

test("themes change the palette", () => {
  const tasks = parsePlan("A | 2026-01-05 | 2026-01-12");
  const light = renderSvg(tasks, { theme: "light" });
  const dark = renderSvg(tasks, { theme: "dark" });
  assert.ok(light.includes(THEMES.light.background));
  assert.ok(dark.includes(THEMES.dark.background));
  assert.notEqual(light, dark);
});

test("weekends and grid can be switched off", () => {
  const tasks = parsePlan("A | 2026-01-05 | 2026-01-12");
  const full = renderSvg(tasks);
  const bare = renderSvg(tasks, { showWeekends: false, showGrid: false });
  assert.ok(full.includes(THEMES.light.weekend));
  assert.ok(!bare.includes(THEMES.light.weekend));
  assert.ok(bare.length < full.length);
});

test("title option is used and escaped", () => {
  const tasks = parsePlan("A | 2026-01-05 | 2026-01-12");
  const svg = renderSvg(tasks, { title: "Q1 <plan>" });
  assert.ok(svg.includes("Q1 &lt;plan&gt;"));
});

test("summary counts", () => {
  const tasks = parsePlan(PLAN);
  const summary = summarise(tasks, computeGeometry(tasks));
  assert.equal(summary.tasks, 5);
  assert.deepEqual(summary.milestones, ["Launch"]);
  assert.equal(summary.dependencies, 4);
  assert.equal(summary.days, 35);
});

test("empty plan still renders something", () => {
  const svg = renderSvg([]);
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("</svg>"));
});

test("cli: writes a file", () => {
  const out = `/tmp/ganttgen-test-${process.pid}.svg`;
  const { svg, code } = render(PLAN, ["--out", out]);
  assert.equal(code, 0);
  assert.match(svg, /wrote /);
  assert.ok(readFileSync(out, "utf8").startsWith("<svg "));
  unlinkSync(out);
});

test("cli: json summary", () => {
  const { svg, code } = render(PLAN, ["--json"]);
  assert.equal(code, 0);
  const payload = JSON.parse(svg);
  assert.equal(payload.tasks, 5);
  assert.equal(payload.warnings.length, 1);
});

test("cli: check mode", () => {
  const { svg, code } = render(PLAN, ["--check"]);
  assert.equal(code, 0);
  assert.match(svg, /5 task\(s\) parsed/);
  assert.match(svg, /warning:/);
});

test("cli: reports parse errors with exit 1", () => {
  const { svg, code } = render("broken line", []);
  assert.equal(code, 1);
  assert.match(svg, /line 1/);
});

test("cli: rejects an unknown theme", () => {
  const { svg, code } = render(PLAN, ["--theme", "neon"]);
  assert.equal(code, 2);
  assert.match(svg, /unknown theme/);
});

test("cli: help", () => {
  const { code } = render("", ["--help"]);
  assert.equal(code, 2);
});

test("compact and long milestone forms retain dependencies", () => {
  const [design, launch, review] = parsePlan([
    "Design | 2026-02-01 | 2026-02-05",
    "Launch | 2026-02-06 | !milestone | after:Design",
    "Review | 2026-02-07 | | milestone | after:Launch",
  ].join("\n"));
  assert.equal(design.milestone, false);
  assert.equal(launch.end, launch.start);
  assert.equal(launch.milestone, true);
  assert.deepEqual(launch.dependencies, ["Design"]);
  assert.deepEqual(review.dependencies, ["Launch"]);
  assert.throws(() => parsePlan("Ship | 2026-02-06 | !milestone | after:Missing"), /unknown task/);
});
