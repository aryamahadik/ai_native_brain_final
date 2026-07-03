import { redirect } from "next/navigation";

/** Home → the default section (mirrors shell.js: `if (!location.hash) '#/initiatives'`). */
export default function Home() {
  redirect("/initiatives");
}
