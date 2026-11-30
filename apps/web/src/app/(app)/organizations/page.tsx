import { redirect } from "next/navigation";

/** Organizations are chosen in the top bar; Home with "Everything" shows them all. */
export default function OldOrganizations() {
  redirect("/");
}
