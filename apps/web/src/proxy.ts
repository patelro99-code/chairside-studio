import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { loginRedirect, routeAccess } from "@/lib/routes";

/**
 * Next.js 16 proxy (formerly middleware): refreshes the Supabase session cookie
 * on each request. Authorisation itself happens in layouts and server actions.
 */
export async function proxy(request: NextRequest) {
  // Lets layouts know the path (used to keep the billing page reachable behind the paywall).
  request.headers.set("x-pathname", request.nextUrl.pathname);
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        },
      },
    },
  );

  // Touching the user triggers a token refresh when needed.
  const { data } = await supabase.auth.getUser();
  if (!data.user && routeAccess(request.nextUrl.pathname) === "protected" && !request.nextUrl.pathname.startsWith("/api/")) {
    const url = new URL(loginRedirect(request.nextUrl.pathname, request.nextUrl.search), request.url);
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/inngest|api/webhooks|l/).*)"],
};
