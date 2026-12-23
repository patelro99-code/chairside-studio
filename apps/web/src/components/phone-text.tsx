import { phoneParts } from "@chairside/content";

/** Public text with every phone number tappable. */
export function PhoneText({ children }: { children: string }) {
  return phoneParts(children).map((p, i) =>
    p.tel ? (
      <a key={i} href={p.tel} className="inline-block whitespace-nowrap py-1 font-semibold underline underline-offset-4">
        {p.text}
      </a>
    ) : (
      p.text
    ),
  );
}
