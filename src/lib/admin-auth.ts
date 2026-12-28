import { NextResponse } from "next/server";

export function isAdminRequest(request: Request): boolean {
  const cookie = request.headers.get("cookie") ?? "";
  return cookie
    .split(";")
    .map((part) => part.trim())
    .some((part) => part === "admin_logged_in=true");
}

export function requireAdmin(request: Request): NextResponse | null {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

export function isCronRequest(request: Request, extraSecretEnv?: string): boolean {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }

  if (extraSecretEnv) {
    const extraSecret = process.env[extraSecretEnv];
    if (extraSecret && extraSecret !== "change_this_to_a_random_secret") {
      const url = new URL(request.url);
      const provided =
        url.searchParams.get("secret") ?? request.headers.get("x-cron-secret");
      if (provided && provided === extraSecret) {
        return true;
      }
    }
  }

  return false;
}

export function requireAdminOrCron(
  request: Request,
  extraSecretEnv?: string,
): NextResponse | null {
  if (isAdminRequest(request) || isCronRequest(request, extraSecretEnv)) {
    return null;
  }
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}
