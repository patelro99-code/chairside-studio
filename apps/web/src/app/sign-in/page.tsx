import { redirect } from "next/navigation";

/** Alias: the sign-in page lives at /login. */
export default function SignInAlias() {
  redirect("/login");
}
