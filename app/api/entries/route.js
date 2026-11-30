import { appendEntry, describeErrors, readEntries, validateEntry } from "../../../lib/entries";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const entries = await readEntries();
    // Newest week first; within a week, keep file order.
    entries.sort((a, b) => b.week_of.localeCompare(a.week_of) || a.id - b.id);
    return Response.json({ entries });
  } catch (error) {
    console.error("GET /api/entries failed:", error);
    return Response.json({ error: "Could not read entries" }, { status: 500 });
  }
}

export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: "The entry couldn't be read. Please try again." },
      { status: 400 }
    );
  }

  const { entry, errors } = validateEntry(body);
  if (Object.keys(errors).length > 0) {
    // `error` is a ready-to-show sentence; `fields` maps each field to its problem.
    return Response.json({ error: describeErrors(errors), fields: errors }, { status: 400 });
  }

  try {
    await appendEntry(entry);
    return Response.json({ entry }, { status: 201 });
  } catch (error) {
    console.error("POST /api/entries failed:", error);
    const locked = error && (error.code === "EBUSY" || error.code === "EPERM");
    return Response.json(
      {
        error: locked
          ? "data/entries.csv is locked (is it open in Excel?)"
          : "Could not save the entry",
      },
      { status: 500 }
    );
  }
}
