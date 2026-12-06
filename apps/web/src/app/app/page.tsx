import { redirect } from "next/navigation";

/** The practice picker moved to /studio. */
export default function LegacyPicker() {
  redirect("/studio");
}
