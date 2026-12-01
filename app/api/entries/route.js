import { appendEntry, describeErrors, readEntries, validateEntry } from "../../../lib/entries";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const entries = await readEntries();
    // Newest week first; within a week, oldest save first.
    entries.sort((a, b) => b.week_of.localeCompare(a.week_of) || a.id - b.id);
    return Response.json({ entries });
  } catch (error) {
    console.error("GET /api/entries failed:", error);
    return Response.json(
      { error: error.userMessage || "Could not read entries." },
      { status: 500 }
    );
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
    const saved = await appendEntry(entry);
    return Response.json({ entry: saved }, { status: 201 });
  } catch (error) {
    if (error.status === 409) {
      return Response.json({ error: error.userMessage }, { status: 409 });
    }
    console.error("POST /api/entries failed:", error);
    return Response.json(
      { error: error.userMessage || "Could not save the entry." },
      { status: 500 }
    );
  }
}
