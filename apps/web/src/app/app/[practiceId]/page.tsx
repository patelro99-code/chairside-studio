import { redirect } from "next/navigation";

/** The practice home is now the single-command studio. */
export default async function PracticeHome({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  redirect(`/studio/${practiceId}`);
}
