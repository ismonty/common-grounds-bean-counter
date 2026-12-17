import { createClient } from "@supabase/supabase-js";

const TABLE = "entries";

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

// Upper limits for one café's week. The busiest real week on record is about
// 1,600 drinks and $3,800, so these leave plenty of headroom while catching typos
// like an extra zero (or five).
const MAX_VALUES = {
  drinks_sold: 5000,
  revenue: 20000,
  loyalty_signups: 500,
  bags_sold: 500,
};

// Counts must be whole numbers; revenue may have cents.
const WHOLE_NUMBER_COLUMNS = ["drinks_sold", "loyalty_signups", "bags_sold"];

// Monthly revenue goal in dollars, across all four cafés combined.
// Progress = revenue from every entry whose week_of falls in the same calendar
// month as the latest week, divided by this goal.
export const MONTHLY_REVENUE_GOAL = 50000;

// ---------- Supabase connection ----------

// An error whose `userMessage` is safe to show in the form.
function friendlyError(userMessage, cause) {
  const error = new Error(userMessage + (cause ? " (" + cause.message + ")" : ""));
  error.userMessage = userMessage;
  return error;
}

let client = null;

// Uses the anon (publishable) key, so access is governed by the table's
// row level security policies. The variables are read only on the server
// (no NEXT_PUBLIC_ prefix), so they are never sent to the browser.
function supabase() {
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw friendlyError(
      "The server isn't connected to the database yet (SUPABASE_URL or SUPABASE_ANON_KEY is missing)."
    );
  }
  client = createClient(url, key, { auth: { persistSession: false } });
  return client;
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

const PAGE_SIZE = 1000; // Supabase returns at most 1000 rows per request by default.

// All entries, oldest first (in the order they were saved).
export async function readEntries() {
  const rows = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase()
      .from(TABLE)
      .select("id, " + COLUMNS.join(", "))
      .order("id", { ascending: true })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw friendlyError("Could not load entries from the database.", error);
    rows.push(...data);
    if (data.length < PAGE_SIZE) break;
  }

  return rows.map((row) => {
    const entry = { id: row.id };
    for (const col of COLUMNS) {
      const raw = row[col];
      entry[col] = NUMERIC_COLUMNS.includes(col)
        ? toNumberOrNull(raw)
        : String(raw ?? "").trim();
    }
    entry.week_of = entry.week_of.slice(0, 10);
    entry.location = canonicalLocation(entry.location);
    return entry;
  });
}

// ---------- CSV export ----------

function csvField(value) {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Same columns and layout as the original data/entries.csv.
export function entriesToCsv(entries) {
  const lines = [COLUMNS.join(",")];
  for (const entry of entries) {
    lines.push(COLUMNS.map((col) => csvField(entry[col])).join(","));
  }
  return lines.join("\n") + "\n";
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
    } else if (n > MAX_VALUES[col]) {
      errors[col] = label + " must be " + MAX_VALUES[col].toLocaleString("en-US") + " or less.";
    } else if (WHOLE_NUMBER_COLUMNS.includes(col) && !Number.isInteger(n)) {
      errors[col] = label + " must be a whole number.";
    }
    entry[col] = n;
  }

  // Cross-field check: each signup happens with a purchase, so a week can't
  // have more loyalty signups than drinks sold.
  if (
    !errors.drinks_sold &&
    !errors.loyalty_signups &&
    entry.loyalty_signups > entry.drinks_sold
  ) {
    errors.loyalty_signups = "Loyalty signups can't be more than drinks sold.";
  }

  entry.notes = typeof data.notes === "string" ? data.notes.trim().replace(/[\r\n]+/g, " ") : "";

  return { entry, errors };
}

// One sentence summarizing every problem, e.g.
// "Please fix: Week of is required. Revenue must be 0 or more."
export function describeErrors(errors) {
  return "Please fix: " + Object.values(errors).join(" ");
}

function formatWeekForMessage(week) {
  const [y, m, d] = week.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function duplicateError(entry) {
  const error = friendlyError(
    entry.location +
      " already has an entry for the week of " +
      formatWeekForMessage(entry.week_of) +
      "."
  );
  error.status = 409;
  return error;
}

// Postgres error code for a unique-constraint violation.
const UNIQUE_VIOLATION = "23505";

// Saves a validated entry and returns the stored row (including its id).
// Each café may have only one entry per week.
export async function appendEntry(entry) {
  const existing = await supabase()
    .from(TABLE)
    .select("id")
    .eq("week_of", entry.week_of)
    .eq("location", entry.location)
    .limit(1);
  if (existing.error) {
    throw friendlyError("Could not save the entry to the database.", existing.error);
  }
  if (existing.data.length > 0) throw duplicateError(entry);

  const row = Object.fromEntries(COLUMNS.map((col) => [col, entry[col]]));
  const { data, error } = await supabase()
    .from(TABLE)
    .insert(row)
    .select("id, " + COLUMNS.join(", "))
    .single();
  // Two saves at the same moment can both pass the check above; the
  // database's unique constraint catches the second one.
  if (error && error.code === UNIQUE_VIOLATION) throw duplicateError(entry);
  if (error) throw friendlyError("Could not save the entry to the database.", error);
  return data;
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
