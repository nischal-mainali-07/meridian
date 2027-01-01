import { NextResponse } from "next/server";
import { getDb } from "@/services/database-auth/local-db";

export async function GET() {
  const db = await getDb();
  await db.get("SELECT 1 AS ok");
  return NextResponse.json({
    ok: true,
    status: "healthy",
  });
}
