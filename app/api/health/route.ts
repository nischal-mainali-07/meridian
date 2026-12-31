import { NextResponse } from "next/server";
import { getDb } from "@/services/database-auth/local-db";

export async function GET() {
  const db = getDb();
  db.prepare("SELECT 1").get();
  return NextResponse.json({
    ok: true,
    status: "healthy",
  });
}
