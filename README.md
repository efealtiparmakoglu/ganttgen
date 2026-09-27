# ganttgen

**Text to Gantt chart SVG — dependency arrows, milestones, three themes, and a validator that tells you when a plan contradicts itself. Zero dependencies.**

```
$ cat plan.txt
# launch plan
Design   | 2026-01-05 | 2026-01-12
Review   | 2026-01-12 | 2026-01-16 | after:Design
Build    | 2026-01-14 | 2026-01-28 | after:Design, Review
Test     | 2026-01-28 | 2026-02-04 | after:Build
Launch   | 2026-02-06 |              | !milestone

$ ganttgen plan.txt --check
ganttgen: 5 task(s) parsed
warning: "Build" starts 2026-01-14, before "Review" ends 2026-01-16

$ ganttgen plan.txt --out plan.svg --title "Q1 launch"
wrote plan.svg (5901 bytes)
```

Project plans live in issue trackers, documents and chat messages; Gantt
charts live in tools that need an account. ganttgen is the missing
connector: plain text in, a real SVG out — dependencies as arrows,
milestones as diamonds, weekend shading and a week grid for scale.

## Why ganttgen

- **A format you can paste anywhere.** `name | start | end [| after:… |
  !milestone]`. Pipes, ISO dates, comments with `#`. No JSON schema, no
  YAML indentation, nothing to get wrong.
- **Dependencies that mean something.** `after:Design, Review` draws
  orthogonal arrows with real arrowheads between the end of one bar and the
  start of another — same-row dependencies draw straight, cross-row
  dependencies elbow around the intervening bars.
- **Milestones as first-class objects.** A `!milestone` task is a single
  day, drawn as a diamond, and the parser refuses a milestone that claims
  to span several days.
- **Rows that pack honestly.** Bars are placed in the first row where they
  do not overlap — a task starting the day another ends still overlaps it,
  because a Gantt bar covers its final day. The tests assert that
  invariant directly.
- **The validator is the point.** `--check` parses the plan and reports
  the contradiction every real plan has: a task that starts before the
  task it depends on has finished. A chart that silently draws an
  impossible plan is worse than no chart.
- **Three themes, real themes.** `light` for screens, `dark` for dark
  mode, `print` in black-and-grey for a PDF that will be printed. Weekend
  shading and the day grid can be switched off for a minimal chart.
- **Safe to render.** Every label goes through XML escaping (a task named
  `A & B <urgent>` cannot break the document), and the output carries a
  `<title>` per bar plus `role="img"` and an `aria-label` for
  accessibility.

## Usage

```sh
ganttgen plan.txt --out plan.svg                 # write the chart
cat plan.txt | ganttgen > plan.svg               # or pipe it
ganttgen plan.txt --check                        # validate only
ganttgen plan.txt --json                         # summary + warnings
ganttgen plan.txt --theme dark --title "Q1"      # theme and title
ganttgen plan.txt --no-weekends --no-grid        # minimal chart
ganttgen plan.txt --day-width 18 --row-height 24 # tighter or roomier
```

Exit codes: 0 ok, 1 runtime or parse error, 2 usage error.

## Development

```sh
node --test test/    # 25 tests
```

The suite covers date arithmetic across month and leap-year boundaries,
every parse error with its line number, the `after:` flag splitting, row
packing (including the end-day overlap rule), geometry rounding to whole
weeks, arrow path shapes for same-row and cross-row dependencies, XML
escaping, milestone geometry, all three themes, empty plans, and every CLI
mode including file output, JSON, `--check` and error exits.

## License

MIT — see [LICENSE](LICENSE).
