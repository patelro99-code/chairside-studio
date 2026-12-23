import type { NoticeView } from "@/lib/notices";

const TONE = { green: "border-ok/25 bg-ok-soft", amber: "border-warn/30 bg-warn-soft", red: "border-bad/30 bg-bad-soft" } as const;
const link = "inline-flex min-h-11 items-center font-medium underline underline-offset-4";

/** Where this piece stands, in one line under the title. The notice itself stays further down, with its own words. */
export function ReviewStrip({ notice, approved, canApprove }: { notice: Pick<NoticeView, "rating" | "passed" | "findings" | "signoff" | "signed"> | null; approved: boolean; /** The person looking can approve it. */ canApprove: boolean }) {
  if (!notice) return <p className="mt-3 rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-ink">Arc couldn&apos;t check this for notices. Refresh the page to try again.</p>;
  const rating = notice.passed ? notice.rating : "red";
  const signed = notice.passed && Boolean(notice.signed);
  const status =
    rating === "green" ? "No advertising notices" : `${rating === "red" ? "Red" : "Amber"} notice${signed ? ": signed by the owner" : approved ? "" : rating === "red" ? ": cannot be approved yet" : ": edit it or get it signed first"}`;
  const count = notice.findings.filter((f) => f.rating !== "green").length;
  const anyone = rating === "green" && !notice.signoff.length;
  return (
    <div role="group" aria-label="Where this stands" className={`mt-3 flex flex-wrap items-center gap-x-5 rounded-xl border px-4 py-1 text-sm text-ink ${TONE[rating]}`}>
      <strong className="py-1 font-semibold">{status}</strong>
      {rating !== "green" && count > 0 && <span className="py-1">{count === 1 ? "1 notice" : `${count} notices`}</span>}
      {!approved && <span className="py-1">Who can approve: {anyone ? "owner, clinician or marketing" : "owner or clinician"}</span>}
      <a href="#notice" className={link}>
        {rating === "green" ? "See the check" : count === 1 ? "Read the notice" : "Read the notices"}
      </a>
      {!approved && canApprove && (
        <a href="#approve" className={link}>
          Go to Approve
        </a>
      )}
    </div>
  );
}
