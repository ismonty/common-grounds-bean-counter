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

// Labels match the form, so messages read the way the user sees the fields.
const FIELD_LABELS = {
  week_of: "Week of",
  location: "Café",
  drinks_sold: "Drinks sold",
  revenue: "Revenue",
  loyalty_signups: "Loyalty signups",
  bags_sold: "Bags sold",
};

function isBlank(value) {
  return value === null || value === undefined || String(value).trim() === "";
}

function isRealDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  );
}

// Every field except notes is required. Returns { entry, errors } where
// errors maps field name -> message the form can show.
export function validateEntry(input) {
  const errors = {};
  const data =
    input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const entry = {};

  const week = typeof data.week_of === "string" ? data.week_of.trim() : "";
  if (isBlank(data.week_of)) {
    errors.week_of = "Week of is required.";
  } else if (!isRealDate(week)) {
    errors.week_of = "Week of must be a real date.";
  }
  entry.week_of = week;

  const location = typeof data.location === "string" ? canonicalLocation(data.location) : "";
  if (isBlank(data.location)) {
    errors.location = "Café is required.";
  } else if (!LOCATIONS.includes(location)) {
    errors.location = "Café must be one of: " + LOCATIONS.join(", ") + ".";
  }
  entry.location = location;

  for (const col of NUMERIC_COLUMNS) {
    const raw = data[col];
    const label = FIELD_LABELS[col];
    if (isBlank(raw)) {
      errors[col] = label + " is required.";
      entry[col] = null;
      continue;
    }
    const n = typeof raw === "number" || typeof raw === "string" ? Number(raw) : NaN;
    if (!Number.isFinite(n)) {
      errors[col] = label + " must be a number.";
    } else if (n < 0) {
      errors[col] = label + " must be 0 or more.";
    }
    entry[col] = n;
  }

  entry.notes = typeof data.notes === "string" ? data.notes.trim().replace(/[\r\n]+/g, " ") : "";

  return { entry, errors };
}

// One sentence summarizing every problem, e.g.
// "Please fix: Week of is required. Revenue must be 0 or more."
export function describeErrors(errors) {
  return "Please fix: " + Object.values(errors).join(" ");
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
