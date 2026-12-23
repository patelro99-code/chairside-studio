/** First stop for keyboard users: jumps past the header to the page itself. The target is the element with id="main". */
export function SkipLink() {
  return (
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-white focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-ink">
      Skip to content
    </a>
  );
}
