import { promises as fs } from "fs";
import path from "path";

export const DATA_FILE = path.join(process.cwd(), "data", "entries.csv");

export const COLUMNS = [
  "week_of",
  "location",
  "drinks_sold",
  "revenue",
  "loyalty_signups",
  "bags_sold",
  "notes",
];

export const LOCATIONS = ["Downtown", "Uptown", "Design District", "Bishop Arts"];

const NUMERIC_COLUMNS = ["drinks_sold", "revenue", "loyalty_signups", "bags_sold"];
const REQUIRED_NUMERIC = ["drinks_sold", "revenue"];

// Monthly revenue goal in dollars, across all four cafés combined.
// Progress = revenue from every entry whose week_of falls in the same calendar
// month as the latest week, divided by this goal.
export const MONTHLY_REVENUE_GOAL = 50000;

// ---------- CSV parsing / writing ----------

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function csvField(value) {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || String(value).trim() === "") {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// Matches "bishop arts", " Bishop Arts " etc. to the canonical café name.
export function canonicalLocation(value) {
  const cleaned = String(value || "").trim();
  const match = LOCATIONS.find((l) => l.toLowerCase() === cleaned.toLowerCase());
  return match || cleaned;
}

// ---------- reading ----------

export async function readRawCsv() {
  return fs.readFile(DATA_FILE, "utf8");
}

export async function readEntries() {
  const rows = parseCsv(await readRawCsv());
  const [header, ...body] = rows;
  if (!header) return [];

  const index = Object.fromEntries(header.map((name, i) => [name.trim(), i]));

  return body.map((cells, rowIndex) => {
    const entry = { id: rowIndex + 1 };
    for (const col of COLUMNS) {
      const raw = index[col] === undefined ? "" : cells[index[col]] ?? "";
      entry[col] = NUMERIC_COLUMNS.includes(col) ? toNumberOrNull(raw) : raw.trim();
    }
    entry.location = canonicalLocation(entry.location);
    return entry;
  });
}

// ---------- validation + writing ----------

export function validateEntry(input) {
  const errors = [];
  const data = input && typeof input === "object" ? input : {};
  const entry = {};

  const week = String(data.week_of || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || isNaN(Date.parse(week))) {
    errors.push("week_of must be a date (YYYY-MM-DD)");
  }
  entry.week_of = week;

  const location = canonicalLocation(data.location);
  if (!LOCATIONS.includes(location)) {
    errors.push("location must be one of: " + LOCATIONS.join(", "));
  }
  entry.location = location;

  for (const col of NUMERIC_COLUMNS) {
    const raw = data[col];
    const blank = raw === null || raw === undefined || String(raw).trim() === "";
    if (blank) {
      if (REQUIRED_NUMERIC.includes(col)) errors.push(col + " is required");
      entry[col] = null;
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      errors.push(col + " must be a number of 0 or more");
    }
    entry[col] = n;
  }

  entry.notes = String(data.notes || "").trim().replace(/[\r\n]+/g, " ");

  return { entry, errors };
}

// Serialize writes so two saves at once can't interleave in the file.
let writeQueue = Promise.resolve();

export function appendEntry(entry) {
  const task = writeQueue.then(async () => {
    const existing = await readRawCsv();
    const line = COLUMNS.map((col) => csvField(entry[col])).join(",");
    const prefix = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    await fs.appendFile(DATA_FILE, prefix + line + "\n", "utf8");
  });
  writeQueue = task.catch(() => {});
  return task;
}

// ---------- summary ----------

export function buildSummary(entries) {
  const weeks = entries.map((e) => e.week_of).filter(Boolean).sort();
  const latestWeek = weeks.length ? weeks[weeks.length - 1] : null;
  const latest = entries.filter((e) => e.week_of === latestWeek);

  const sum = (rows, col) => rows.reduce((total, e) => total + (e[col] || 0), 0);

  const byLocation = LOCATIONS.map((location) => {
    const rows = latest.filter((e) => e.location === location);
    return rows.length ? { location, revenue: sum(rows, "revenue") } : null;
  }).filter(Boolean);

  let goalProgress = null;
  if (MONTHLY_REVENUE_GOAL && latestWeek) {
    const month = latestWeek.slice(0, 7);
    const monthRevenue = sum(
      entries.filter((e) => e.week_of.startsWith(month)),
      "revenue"
    );
    goalProgress = (monthRevenue / MONTHLY_REVENUE_GOAL) * 100;
  }

  return {
    latest_week: latestWeek,
    drinks_latest_week: latestWeek ? sum(latest, "drinks_sold") : null,
    revenue_latest_week: latestWeek ? sum(latest, "revenue") : null,
    goal_progress_pct: goalProgress,
    by_location: byLocation,
  };
}
