import { NextResponse } from "next/server";
import {
  destroySession,
  isCrossOriginWrite,
  SESSION_COOKIE,
} from "@/services/database-auth/auth";

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  await destroySession();
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
