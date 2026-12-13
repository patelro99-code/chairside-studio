import "server-only";
import { generateKitForCase, type KitResult } from "@/lib/kits";

/** After consent: generate the case's campaign kit (gate, cap and pause re-checked atomically). */
export async function resumeCaseDrafting(_practiceId: string, caseId: string): Promise<KitResult> {
  return generateKitForCase(caseId);
}
