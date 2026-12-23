/** Plain on purpose: it says the page is on its way, with nothing that flashes. */
export default function Loading() {
  return (
    <div className="mx-auto max-w-[1120px] px-6 pb-24 pt-12" role="status">
      <p className="text-lg text-slate">Loading…</p>
    </div>
  );
}
