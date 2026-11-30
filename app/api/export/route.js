import { entriesToCsv, readEntries } from "../../../lib/entries";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const csv = entriesToCsv(await readEntries());
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="bean-counter-entries.csv"',
      },
    });
  } catch (error) {
    console.error("GET /api/export failed:", error);
    return Response.json(
      { error: error.userMessage || "Could not export entries." },
      { status: 500 }
    );
  }
}
