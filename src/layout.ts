/* layout.ts — from tasks to geometry: x positions, rows, dependency paths. */

import { daysBetween, type Task } from "./parse.ts";

export interface Theme {
  background: string;
  text: string;
  muted: string;
  grid: string;
  bar: string;
  barText: string;
  milestone: string;
  arrow: string;
  weekend: string;
}

export const THEMES: Record<string, Theme> = {
  light: {
    background: "#ffffff",
    text: "#1f2933",
    muted: "#7b8794",
    grid: "#e4e7eb",
    bar: "#3b82f6",
    barText: "#ffffff",
    milestone: "#e11d48",
    arrow: "#52606d",
    weekend: "#f5f7fa",
  },
  dark: {
    background: "#0f172a",
    text: "#e2e8f0",
    muted: "#94a3b8",
    grid: "#1e293b",
    bar: "#38bdf8",
    barText: "#0f172a",
    milestone: "#fb7185",
    arrow: "#64748b",
    weekend: "#131c31",
  },
  print: {
    background: "#ffffff",
    text: "#000000",
    muted: "#555555",
    grid: "#cccccc",
    bar: "#334155",
    barText: "#ffffff",
    milestone: "#991b1b",
    arrow: "#000000",
    weekend: "#f0f0f0",
  },
};

export interface Geometry {
  marginLeft: number;
  marginTop: number;
  dayWidth: number;
  rowHeight: number;
  barHeight: number;
  labelWidth: number;
  headerHeight: number;
  width: number;
  height: number;
  totalDays: number;
  minDate: string;
  maxDate: string;
}

export interface PlacedTask extends Task {
  row: number;
  x: number;
  width: number;
  y: number;
}

export interface Arrow {
  from: PlacedTask;
  to: PlacedTask;
  path: string;
}

export interface LayoutOptions {
  dayWidth?: number;
  rowHeight?: number;
  labelWidth?: number;
}

const DEFAULTS = { dayWidth: 26, rowHeight: 30, labelWidth: 170 };

/** Pack tasks into rows: a task goes in the first row where it fits. */
export function assignRows(tasks: Task[]): Map<string, number> {
  const rows: string[][] = [];
  const placement = new Map<string, number>();

  for (const task of tasks) {
    const start = Date.parse(`${task.start}T00:00:00Z`);
    const end = start + (task.milestone ? 0 : daysBetween(task.start, task.end)) * 86_400_000;
    let row = rows.findIndex((occupants) =>
      occupants.every((name) => {
        const other = tasks.find((candidate) => candidate.name === name)!;
        const otherStart = Date.parse(`${other.start}T00:00:00Z`);
        const otherEnd = otherStart + (other.milestone ? 0 : daysBetween(other.start, other.end)) * 86_400_000;
        return end < otherStart || start > otherEnd;
      }),
    );
    if (row === -1) {
      rows.push([]);
      row = rows.length - 1;
    }
    rows[row].push(task.name);
    placement.set(task.name, row);
  }
  return placement;
}

export function computeGeometry(tasks: Task[], options: LayoutOptions = {}): Geometry {
  const dayWidth = options.dayWidth ?? DEFAULTS.dayWidth;
  const rowHeight = options.rowHeight ?? DEFAULTS.rowHeight;
  const labelWidth = options.labelWidth ?? DEFAULTS.labelWidth;

  if (tasks.length === 0) {
    return {
      marginLeft: labelWidth,
      marginTop: 44,
      dayWidth,
      rowHeight,
      barHeight: 16,
      labelWidth,
      headerHeight: 28,
      width: labelWidth + 14 * dayWidth + 24,
      height: 44 + 20,
      totalDays: 14,
      minDate: "",
      maxDate: "",
    };
  }

  let minDate = tasks[0].start;
  let maxDate = tasks[0].end;
  for (const task of tasks) {
    if (task.start < minDate) minDate = task.start;
    if (task.end > maxDate) maxDate = task.end;
  }
  // round the window out to whole weeks so the header reads like a calendar
  const min = new Date(`${minDate}T00:00:00Z`);
  min.setUTCDate(min.getUTCDate() - min.getUTCDay());
  const max = new Date(`${maxDate}T00:00:00Z`);
  max.setUTCDate(max.getUTCDate() + (6 - max.getUTCDay()));

  const minIso = min.toISOString().slice(0, 10);
  const maxIso = max.toISOString().slice(0, 10);
  const totalDays = daysBetween(minIso, maxIso) + 1;
  const rows = assignRows(tasks);
  let rowCount = 0;
  for (const row of rows.values()) rowCount = Math.max(rowCount, row + 1);

  const marginTop = 44;
  const headerHeight = 28;
  const marginTopTotal = marginTop + headerHeight;
  return {
    marginLeft: labelWidth,
    marginTop: marginTopTotal,
    dayWidth,
    rowHeight,
    barHeight: 16,
    labelWidth,
    headerHeight,
    width: labelWidth + totalDays * dayWidth + 24,
    height: marginTopTotal + rowCount * rowHeight + 16,
    totalDays,
    minDate: minIso,
    maxDate: maxIso,
  };
}

export function placeTasks(tasks: Task[], geometry: Geometry): PlacedTask[] {
  const rows = assignRows(tasks);
  return tasks.map((task) => {
    const row = rows.get(task.name) ?? 0;
    const offset = daysBetween(geometry.minDate, task.start);
    const x = geometry.marginLeft + offset * geometry.dayWidth;
    const span = task.milestone ? 1 : daysBetween(task.start, task.end) + 1;
    return {
      ...task,
      row,
      x,
      width: task.milestone ? geometry.dayWidth : span * geometry.dayWidth,
      y: geometry.marginTop + row * geometry.rowHeight + (geometry.rowHeight - geometry.barHeight) / 2,
    };
  });
}

/** Orthogonal dependency arrow from the end of one bar to the start of another. */
export function dependencyArrows(placed: PlacedTask[]): Arrow[] {
  const byName = new Map(placed.map((task) => [task.name, task]));
  const arrows: Arrow[] = [];

  for (const task of placed) {
    for (const dependency of task.dependencies) {
      const from = byName.get(dependency);
      if (!from) continue;
      const startX = from.x + from.width;
      const startY = from.y + 8; // mid-height of the bar
      const endX = task.x;
      const endY = task.y + 8;
      const elbow = startX + 10;
      let path: string;
      if (task.row === from.row) {
        path = `M ${startX} ${startY} L ${endX - 6} ${endY}`;
      } else {
        const drop = endX - 12 > elbow ? endX - 12 : elbow;
        path = `M ${startX} ${startY} L ${elbow} ${startY} L ${drop} ${endY} L ${endX - 6} ${endY}`;
      }
      arrows.push({ from, to: task, path });
    }
  }
  return arrows;
}
