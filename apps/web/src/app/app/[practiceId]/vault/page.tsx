import { notFound } from "next/navigation";
import { requirePractice } from "@/lib/practice";
import { createClient } from "@/lib/supabase/server";
import { vaultLive } from "@/lib/vault";
import { AddPatientForm, EnableForm, ShredForm } from "./forms";

export const dynamic = "force-dynamic";
export const metadata = { title: "Clinical vault · Arc" };

export default async function VaultPage({ params }: { params: Promise<{ practiceId: string }> }) {
  const { practiceId } = await params;
  const { role } = await requirePractice(practiceId);
  if (role === "marketing") notFound();
  const isOwner = role === "owner" || role === "super_admin";
  const supabase = await createClient();
  const [{ data: vault }, { data: patients }, { data: counts }] = await Promise.all([
    supabase.from("practice_vault").select("enabled, mk_source, enabled_at").eq("practice_id", practiceId).maybeSingle(),
    supabase.from("vault_patients").select("id, label, consent_recorded_at, created_at, shredded_at").eq("practice_id", practiceId).order("created_at", { ascending: false }),
    supabase.from("media_assets").select("vault_patient_id").eq("practice_id", practiceId).eq("bucket", "clinical-vault"),
  ]);
  const perPatient = new Map<string, number>();
  for (const c of counts ?? []) perPatient.set(c.vault_patient_id!, (perPatient.get(c.vault_patient_id!) ?? 0) + 1);

  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold">Clinical Vault</h1>
        <p className="mt-1 text-sm text-slate">
          Optional. Use it only when you need to keep identifiable photos linked to a patient (for example, full-face smile makeovers
          with written consent). Everything else should go through the standard anonymise-first flow.
        </p>
      </div>

      <section className="rounded-lg border border-stone-200 bg-white p-5 text-sm">
        <h2 className="font-semibold">How it protects patients</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-ink/80">
          <li>Each patient gets their own encryption key; each practice has its own key that wraps them.</li>
          <li>Files are stored only as AES-256 ciphertext and are decrypted on demand for owners and clinicians.</li>
          <li>We store a keyed hash of your record number, never names or dates of birth.</li>
          <li>Shredding a patient destroys their key: every copy of their photos, including backups, becomes unreadable.</li>
          <li>This is server-side envelope encryption, not end-to-end: the app decrypts while serving an authorised request.</li>
        </ul>
        {!vaultLive() && (
          <p className="mt-3 rounded bg-amber-50 p-2 text-amber-900">
            Sandbox key in use. Don&apos;t store real patient photos until the platform master key is configured.
          </p>
        )}
      </section>

      {!vault?.enabled ? (
        isOwner ? <EnableForm practiceId={practiceId} /> : <p className="text-sm text-slate">Your practice owner can switch the vault on.</p>
      ) : (
        <>
          <p className="text-sm text-green-800">
            On since {new Date(vault.enabled_at!).toLocaleDateString("en-GB")} · key source {vault.mk_source === "sandbox" ? "sandbox" : "platform master key"}
          </p>
          <AddPatientForm practiceId={practiceId} />
          <section>
            <h2 className="font-semibold">Patients</h2>
            <ul className="mt-3 divide-y divide-stone-100 rounded-lg border border-stone-200 bg-white">
              {(patients ?? []).length === 0 && <li className="px-4 py-3 text-sm text-slate/80">No vault patients yet.</li>}
              {(patients ?? []).map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                  <span>
                    {p.shredded_at ? <span className="text-stone-400">Shredded {new Date(p.shredded_at).toLocaleDateString("en-GB")}</span> : p.label}
                    {!p.shredded_at && (
                      <span className="ml-2 text-xs text-slate/80">
                        {perPatient.get(p.id) ?? 0} photo(s) · consent {p.consent_recorded_at ? "recorded" : "not recorded"}
                      </span>
                    )}
                  </span>
                  {!p.shredded_at && isOwner && <ShredForm practiceId={practiceId} patientId={p.id} />}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
