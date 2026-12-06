import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Post-sign-in router: Super-Admin → console, everyone else → their practice. */
export default async function Portal() {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  redirect(user.isSuperAdmin ? "/admin" : "/app");
}
