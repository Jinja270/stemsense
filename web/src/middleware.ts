import { NextRequest, NextResponse } from "next/server";

export function middleware(request: NextRequest) {
  const backendBase = (process.env.BACKEND_URL || "http://127.0.0.1:8000").replace(
    /\/+$/,
    ""
  );
  const targetUrl = new URL(
    `${request.nextUrl.pathname}${request.nextUrl.search}`,
    `${backendBase}/`
  );

  // Prevent accidental self-proxy loops when BACKEND_URL matches this Next.js origin.
  if (targetUrl.origin === request.nextUrl.origin) {
    return NextResponse.next();
  }

  const requestHeaders = new Headers(request.headers);
  const callerHost =
    request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
  if (callerHost) {
    requestHeaders.set("x-stemsense-forwarded-host", callerHost);
  }
  const existingXff = request.headers.get("x-forwarded-for");
  const reqIp = (request as NextRequest & { ip?: string }).ip || "";
  if (!existingXff && reqIp) {
    requestHeaders.set("x-forwarded-for", reqIp);
  }

  return NextResponse.rewrite(targetUrl, {
    request: {
      headers: requestHeaders,
    },
  });
}

export const config = {
  matcher: ["/api/:path*", "/health"],
};
