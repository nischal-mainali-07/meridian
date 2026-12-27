import { NextResponse } from "next/server";
import { getSessionUser } from "@/services/database-auth/auth";

export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json({ ok: true, user });
}
