"use client";

import { useEffect, useRef } from "react";
// Types only: importing values from the content package here would send all of it to every patient's phone.
import type { Treatment } from "@chairside/content";
import { PrivacyLink } from "@/components/privacy-link";
import { useSend } from "@/components/use-send";
import type { EnquiryErrors } from "@/lib/enquiries";
import { sendEnquiry, type FormState } from "./actions";

const field = "mt-1.5 w-full rounded-xl border bg-white px-4 py-3 text-[0.9375rem] text-ink";
const choice =
  "relative inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 py-2 text-sm text-slate has-[:checked]:border-ink has-[:checked]:bg-parchment has-[:checked]:font-semibold has-[:checked]:text-ink";

export interface EnquiryFormProps {
  /** One id for each time the page is opened, so sending the same answers twice makes one enquiry. */
  formId: string;
  page: string;
  via: string | null;
  channel: string | null;
  treatment: Treatment;
  practiceName: string;
  phone: string | null;
  buttonBg: string;
  notice: string;
  treatments: Array<[key: string, label: string]>;
  windows: Array<[key: string, label: string]>;
}

function FieldError({ id, children }: { id: string; children?: string }) {
  if (!children) return null;
  return (
    <span id={id} className="mt-1.5 block text-sm font-medium text-bad">
      {children}
    </span>
  );
}

export function EnquiryForm(p: EnquiryFormProps) {
  const failed: FormState = { ok: false, message: `Not sent. Your answers are still here. Try again, or call ${p.phone ?? "the practice"}.` };
  const { state, formAction, onSubmit, pending } = useSend<FormState>(sendEnquiry, null, failed);
  const form = useRef<HTMLFormElement>(null);
  const thanks = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (state?.ok) thanks.current?.focus();
    else if (state?.errors) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);

  if (state?.ok) {
    return (
      <div className="rounded-2xl border border-line bg-white p-8" role="status">
        <h2 ref={thanks} tabIndex={-1} className="font-display text-3xl font-light text-ink">
          Thank you
        </h2>
        <p className="mt-3 text-slate">Your enquiry has reached {p.practiceName}. Reception will reply using the details you gave.</p>
      </div>
    );
  }
  const v = state?.values;
  const errors: EnquiryErrors = state?.errors ?? {};
  const invalid = (k: keyof EnquiryErrors, also?: string) => ({
    "aria-invalid": errors[k] ? true : undefined,
    "aria-describedby": [errors[k] && `enquiry-${k}-error`, also].filter(Boolean).join(" ") || undefined,
  });
  return (
    <form ref={form} action={formAction} onSubmit={onSubmit} className="rounded-2xl border border-line bg-white p-[min(1.5rem,6vw)] sm:p-8" noValidate>
      <input type="hidden" name="form" value={p.formId} />
      <input type="hidden" name="page" value={p.page} />
      {p.via && <input type="hidden" name="via" value={p.via} />}
      {p.channel && <input type="hidden" name="c" value={p.channel} />}
      {/* Spam trap. The name means nothing, so browsers and password managers have no reason to fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Leave this empty
          <input name="q7x" tabIndex={-1} autoComplete="off" data-1p-ignore data-bwignore data-lpignore="true" data-form-type="other" />
        </label>
      </div>
      <h2 className="font-display text-[clamp(1.5rem,8vw,1.875rem)] font-light leading-tight text-ink [overflow-wrap:break-word]">Ask about a consultation</h2>
      <p className="mt-2 text-sm text-slate">{p.notice}</p>
      <p className="mt-2 text-sm text-slate">Nervous about the dentist? You can tell us when we call.</p>

      <div className="mt-6 grid grid-cols-1 gap-5">
        <label className="block text-sm font-medium text-ink">
          Your name
          <input name="name" required autoComplete="name" defaultValue={v?.name} className={field} {...invalid("name")} />
          <FieldError id="enquiry-name-error">{errors.name}</FieldError>
        </label>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <label className="block text-sm font-medium text-ink">
            Phone
            <input name="phone" type="tel" autoComplete="tel" defaultValue={v?.phone} className={field} {...invalid("phone", "enquiry-contact-hint")} />
            <FieldError id="enquiry-phone-error">{errors.phone}</FieldError>
          </label>
          <label className="block text-sm font-medium text-ink">
            Email
            <input name="email" type="email" autoComplete="email" defaultValue={v?.email} className={field} {...invalid("email", "enquiry-contact-hint")} />
            <FieldError id="enquiry-email-error">{errors.email}</FieldError>
          </label>
        </div>
        <p id="enquiry-contact-hint" className="-mt-2 text-xs text-slate">
          Give at least one, so reception can reach you.
        </p>
        <label className="block text-sm font-medium text-ink">
          Treatment you&apos;re asking about
          <select name="treatment" defaultValue={v?.treatment || p.treatment} className={field}>
            {p.treatments.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium text-ink">Best time to contact you</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {p.windows.map(([k, label]) => (
              <label key={k} className={choice}>
                <input type="radio" name="window" value={k} defaultChecked={k === (v?.window ?? "any")} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="min-w-0">
          <legend className="text-sm font-medium text-ink">Are you already a patient here?</legend>
          <div className="mt-2 flex flex-wrap gap-3">
            {[
              ["no", "No"],
              ["yes", "Yes"],
            ].map(([k, label]) => (
              <label key={k} className={choice}>
                <input type="radio" name="existing" value={k} defaultChecked={k === (v?.existing ?? "no")} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          {/* The words flow round the tick box and then use the full width, so large text never ends up in a thin column. */}
          <label className="flow-root cursor-pointer rounded-xl border border-control p-[min(0.75rem,3vw)] text-sm leading-6 text-ink [overflow-wrap:break-word] sm:p-4">
            <input type="checkbox" name="consent" required defaultChecked={v?.consent} className="float-left mr-3 h-6 w-6 accent-ink" {...invalid("consent", "enquiry-consent-hint")} />
            I agree that {p.practiceName} may contact me about this enquiry using the details above. They won&apos;t be used for marketing, and are deleted when no longer needed.
          </label>
          <p id="enquiry-consent-hint" className="mt-1.5 text-xs text-slate">
            You need to tick this box to send the form.
          </p>
          <FieldError id="enquiry-consent-error">{errors.consent}</FieldError>
        </div>
        {/* Privacy link for this form goes here: see components/privacy-link.tsx */}
        <PrivacyLink form="enquiry" className="text-ink" />
      </div>

      {state && !state.ok && (
        <p className="mt-5 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad" role="alert">
          {state.message}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        style={{ backgroundColor: p.buttonBg, color: "#FFFFFF" }}
        className="mt-6 min-h-12 w-full rounded-full px-6 py-3 text-[0.9375rem] font-semibold transition hover:opacity-90 disabled:opacity-50 sm:w-auto sm:px-10"
      >
        {pending ? "Sending…" : "Send enquiry"}
      </button>
    </form>
  );
}
