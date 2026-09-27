/* svg.ts — render the layout as an SVG document. */

import { addDays, daysBetween, type Task } from "./parse.ts";
import {
  computeGeometry,
  dependencyArrows,
  placeTasks,
  THEMES,
  type Geometry,
  type LayoutOptions,
  type Theme,
} from "./layout.ts";

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function weekLabel(date: string): string {
  const stamp = new Date(`${date}T00:00:00Z`);
  return `${MONTHS[stamp.getUTCMonth()]} ${stamp.getUTCDate()}`;
}

function isWeekend(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

export interface RenderOptions extends LayoutOptions {
  theme?: string;
  title?: string;
  showWeekends?: boolean;
  showGrid?: boolean;
}

export function renderSvg(tasks: Task[], options: RenderOptions = {}): string {
  const theme: Theme = THEMES[options.theme ?? "light"] ?? THEMES.light;
  const geometry = computeGeometry(tasks, options);
  const placed = placeTasks(tasks, geometry);
  const arrows = dependencyArrows(placed);
  const showWeekends = options.showWeekends !== false;
  const showGrid = options.showGrid !== false;
  const title = options.title ?? "Gantt chart";

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${geometry.width}" height="${geometry.height}" ` +
      `viewBox="0 0 ${geometry.width} ${geometry.height}" role="img" aria-label="${escapeXml(title)}">`,
  );
  parts.push(`<title>${escapeXml(title)}</title>`);
  parts.push(
    `<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">` +
      `<path d="M 0 0 L 10 5 L 0 10 z" fill="${theme.arrow}"/></marker></defs>`,
  );
  parts.push(`<rect width="${geometry.width}" height="${geometry.height}" fill="${theme.background}"/>`);
  parts.push(
    `<text x="12" y="24" font-family="ui-sans-serif, system-ui, sans-serif" font-size="15" ` +
      `font-weight="600" fill="${theme.text}">${escapeXml(title)}</text>`,
  );

  // date header: one label per week (an empty plan has no dates to walk)
  const headerY = geometry.marginTop - 8;
  const hasTimeline = geometry.minDate !== "";
  for (let offset = 0; hasTimeline && offset < geometry.totalDays; offset += 7) {
    const date = addDays(geometry.minDate, offset);
    const x = geometry.marginLeft + offset * geometry.dayWidth;
    parts.push(
      `<text x="${x}" y="${headerY}" font-family="ui-sans-serif, system-ui, sans-serif" ` +
        `font-size="10" fill="${theme.muted}">${escapeXml(weekLabel(date))}</text>`,
    );
  }

  if ((showGrid || showWeekends) && hasTimeline) {
    for (let offset = 0; offset < geometry.totalDays; offset++) {
      const date = addDays(geometry.minDate, offset);
      const x = geometry.marginLeft + offset * geometry.dayWidth;
      if (showWeekends && isWeekend(date)) {
        parts.push(
          `<rect x="${x}" y="${geometry.marginTop}" width="${geometry.dayWidth}" ` +
            `height="${geometry.height - geometry.marginTop - 16}" fill="${theme.weekend}"/>`,
        );
      } else if (showGrid) {
        parts.push(
          `<line x1="${x}" y1="${geometry.marginTop}" x2="${x}" y2="${geometry.height - 16}" ` +
            `stroke="${theme.grid}" stroke-width="1"/>`,
        );
      }
    }
  }

  for (const arrow of arrows) {
    parts.push(
      `<path d="${arrow.path}" fill="none" stroke="${theme.arrow}" stroke-width="1.4" ` +
        `marker-end="url(#arrow)"/>`,
    );
  }

  for (const task of placed) {
    const labelY = task.y + geometry.barHeight - 4;
    parts.push(
      `<text x="${geometry.labelWidth - 10}" y="${labelY}" text-anchor="end" ` +
        `font-family="ui-sans-serif, system-ui, sans-serif" font-size="12" ` +
        `fill="${theme.text}">${escapeXml(task.name)}</text>`,
    );
    if (task.milestone) {
      const cx = task.x + geometry.dayWidth / 2;
      const cy = task.y + geometry.barHeight / 2;
      const size = geometry.barHeight / 2 + 2;
      parts.push(
        `<path d="M ${cx} ${cy - size} L ${cx + size} ${cy} L ${cx} ${cy + size} L ${cx - size} ${cy} z" ` +
          `fill="${theme.milestone}"><title>${escapeXml(task.name)}</title></path>`,
      );
    } else {
      const radius = Math.min(3, geometry.barHeight / 4);
      parts.push(
        `<rect x="${formatNumber(task.x)}" y="${formatNumber(task.y)}" ` +
          `width="${formatNumber(Math.max(task.width, 1))}" height="${geometry.barHeight}" ` +
          `rx="${radius}" fill="${theme.bar}"><title>${escapeXml(task.name)}: ${task.start} → ${task.end}</title></rect>`,
      );
      if (task.width > geometry.barHeight * 4) {
        parts.push(
          `<text x="${formatNumber(task.x + 6)}" y="${labelY}" font-family="ui-sans-serif, system-ui, sans-serif" ` +
            `font-size="10" fill="${theme.barText}">${escapeXml(`${daysBetween(task.start, task.end) + 1}d`)}</text>`,
        );
      }
    }
  }

  parts.push(
    `<line x1="0" y1="${geometry.height - 16}" x2="${geometry.width}" y2="${geometry.height - 16}" ` +
      `stroke="${theme.grid}" stroke-width="1"/>`,
  );
  parts.push("</svg>");
  return parts.join("\n");
}

export function summarise(tasks: Task[], geometry: Geometry): Record<string, unknown> {
  const milestones = tasks.filter((task) => task.milestone).map((task) => task.name);
  const dependencies = tasks.reduce((total, task) => total + task.dependencies.length, 0);
  return {
    tasks: tasks.length,
    milestones,
    dependencies,
    start: geometry.minDate,
    end: geometry.maxDate,
    days: geometry.totalDays,
    width: geometry.width,
    height: geometry.height,
  };
}
