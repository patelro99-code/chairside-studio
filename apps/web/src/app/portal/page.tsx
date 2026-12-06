import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { homeFor } from "@/lib/routes";

export const dynamic = "force-dynamic";

/** Post-sign-in router: Super-Admin → console, everyone else → the studio. */
export default async function Portal() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  redirect(homeFor(user));
}
