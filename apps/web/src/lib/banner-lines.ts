/** The fixed emergency text, one line for each number to call. Only splits it: every word stays, in the same order. */
export function bannerLines(text: string): string[] {
  return text.split(/(?<=\.) (?=Out of hours, call NHS 111\.|If you have difficulty breathing)/);
}
