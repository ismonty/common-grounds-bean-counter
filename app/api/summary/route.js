import { buildSummary, readEntries } from "../../../lib/entries";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(buildSummary(await readEntries()));
  } catch (error) {
    console.error("GET /api/summary failed:", error);
    return Response.json({ error: "Could not build summary" }, { status: 500 });
  }
}
