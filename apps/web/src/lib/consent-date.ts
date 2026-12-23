/** Rules both consent forms share about the date the patient signed. Safe to use in the browser. */

export const ukToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(now);

/** Null = fine. The date is never filled in for people: a guessed date would be a false record. */
export function signedOnProblem(signedOn: string, today = ukToday()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(signedOn)) return "Enter the date the patient signed.";
  return signedOn > today ? "The date the patient signed can't be in the future." : null;
}

/** Why a new patient's consent isn't complete yet in the Video studio. Null = complete. */
export function newConsentProblem(f: { firstName: string; signedOn: string; agreed: boolean }, today = ukToday()): string | null {
  if (!f.agreed || !f.firstName.trim()) return "Confirm the patient's signed consent to appear in your marketing.";
  return signedOnProblem(f.signedOn, today);
}
