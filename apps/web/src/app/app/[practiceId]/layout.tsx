import { headers } from "next/headers";
import { AppShell } from "@/components/app-shell";

/** Settings and detail pages share the studio shell; billing stays reachable behind the paywall. */
export default async function PracticeLayout({ children, params }: { children: React.ReactNode; params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const path = (await headers()).get("x-pathname") ?? "";
  if (path.startsWith(`/app/${practiceId}/billing`)) {
    return <div className="legacy min-h-screen"><main className="mx-auto max-w-3xl px-6 py-12">{children}</main></div>;
  }
  return (
    <AppShell practiceId={practiceId} legacy>
      {children}
    </AppShell>
  );
}
