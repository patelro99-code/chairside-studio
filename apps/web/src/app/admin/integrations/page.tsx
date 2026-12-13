import { requireSuperAdmin } from "@/lib/auth";
import { integrationStatuses } from "@/lib/integrations";
import { automationStatuses, loadHeartbeats } from "@/lib/ops";
import { Automations } from "./automations";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  await requireSuperAdmin();
  const statuses = integrationStatuses();
  const automations = automationStatuses(process.env, await loadHeartbeats().catch(() => []));

  return (
    <div className="space-y-10">
      <Automations rows={automations} />
      <div>
      <h1 className="text-2xl font-semibold">Integrations</h1>
      <p className="mt-1 text-sm text-stone-600">
        Each service runs live once its environment variables are set in Vercel; until then a sandbox keeps every
        workflow usable. Values are never shown here.
      </p>
      <table className="mt-6 w-full overflow-hidden rounded-lg border border-stone-200 bg-white text-sm">
        <thead className="bg-stone-100 text-left text-stone-600">
          <tr>
            <th className="px-4 py-2 font-medium">Service</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Environment variables</th>
            <th className="px-4 py-2 font-medium">Sandbox behaviour</th>
          </tr>
        </thead>
        <tbody>
          {statuses.map((s) => (
            <tr key={s.key} className="border-t border-stone-100 align-top">
              <td className="px-4 py-3 font-medium">{s.label}</td>
              <td className="px-4 py-3">
                {s.live ? (
                  <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-800">live</span>
                ) : s.required ? (
                  <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-800">missing</span>
                ) : (
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">sandbox</span>
                )}
              </td>
              <td className="px-4 py-3 font-mono text-xs">{s.envVars.join(", ")}</td>
              <td className="px-4 py-3 text-stone-600">{s.sandboxBehaviour}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
