import { NextResponse } from "next/server";
import { destroySession, SESSION_COOKIE } from "@/services/database-auth/auth";

export async function POST() {
  await destroySession();
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
