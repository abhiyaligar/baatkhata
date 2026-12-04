import { redirect } from "next/navigation";

/** Legacy `/landing` URL — brutalist home now lives at `/`. */
export default function LandingRedirect() {
  redirect("/");
}
