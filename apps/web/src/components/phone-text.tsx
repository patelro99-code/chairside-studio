import { phoneParts } from "@chairside/content";

/** Public text with every phone number tappable. A full stop or comma after a number stays on the same line as it. */
export function PhoneText({ children, bigLinks = false }: { children: string; bigLinks?: boolean }) {
  const parts = phoneParts(children);
  const tail = (i: number) => (parts[i]?.tel ? (/^[.,;:!?)]+/.exec(parts[i + 1]?.tel ? "" : (parts[i + 1]?.text ?? ""))?.[0] ?? "") : "");
  return parts.map((p, i) =>
    p.tel ? (
      <span key={i} className="whitespace-nowrap">
        <a href={p.tel} className={`font-semibold underline underline-offset-4 ${bigLinks ? "-mx-2 inline-flex min-h-11 items-center px-2" : "inline-block py-1"}`}>
          {p.text}
        </a>
        {tail(i)}
      </span>
    ) : (
      p.text.slice(i > 0 ? tail(i - 1).length : 0)
    ),
  );
}
