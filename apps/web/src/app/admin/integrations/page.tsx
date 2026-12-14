import { Badge } from "@/components/ui";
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
      <h1>Integrations</h1>
      <p className="mt-1 text-sm text-slate">
        Each service runs live once its environment variables are set in Vercel; until then a sandbox keeps every
        workflow usable. Values are never shown here.
      </p>
      <table className="mt-6 w-full overflow-hidden rounded-xl border border-line bg-enamel text-sm">
        <thead className="bg-parchment text-left text-slate">
          <tr>
            <th className="px-4 py-2 font-medium">Service</th>
            <th className="px-4 py-2 font-medium">Status</th>
            <th className="px-4 py-2 font-medium">Environment variables</th>
            <th className="px-4 py-2 font-medium">Sandbox behaviour</th>
          </tr>
        </thead>
        <tbody>
          {statuses.map((s) => (
            <tr key={s.key} className="border-t border-line align-top">
              <td className="px-4 py-3 font-medium">{s.label}</td>
              <td className="px-4 py-3">
                {s.live ? (
                  <Badge tone="good">Live</Badge>
                ) : s.required ? (
                  <Badge tone="bad">Missing</Badge>
                ) : (
                  <Badge tone="warn">Waiting on keys</Badge>
                )}
              </td>
              <td className="px-4 py-3 font-mono text-xs">{s.envVars.join(", ")}</td>
              <td className="px-4 py-3 text-slate">{s.sandboxBehaviour}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}
