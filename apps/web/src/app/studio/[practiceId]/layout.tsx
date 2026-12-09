import { AppShell } from "@/components/app-shell";

export default async function StudioLayout({ children, params }: { children: React.ReactNode; params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  return <AppShell practiceId={practiceId}>{children}</AppShell>;
}
