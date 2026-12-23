/**
 * THE ONE PLACE FOR PRIVACY LINKS.
 * Nothing shows until the owner has an approved privacy notice. Then put its address here, for each form:
 * the enquiry form collects for the practice, the invitation form collects for Arc.
 */
export const PRIVACY_NOTICE_URL: { enquiry: string | null; invitation: string | null } = { enquiry: null, invitation: null };

export function PrivacyLink({ form, className = "" }: { form: keyof typeof PRIVACY_NOTICE_URL; className?: string }) {
  const url = PRIVACY_NOTICE_URL[form];
  if (!url) return null;
  return (
    <a href={url} className={`text-sm underline underline-offset-4 ${className}`}>
      Privacy notice
    </a>
  );
}
