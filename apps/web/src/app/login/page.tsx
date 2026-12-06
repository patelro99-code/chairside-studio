import { redirect } from "next/navigation";

/** Old address: the portal sign-in now lives at /sign-in. */
export default function LegacyLogin() {
  redirect("/sign-in");
}
