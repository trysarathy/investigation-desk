import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DEMO_COOKIE } from "@/lib/clearline/public-demo";

export const dynamic = "force-dynamic";

/** Leaves the public demo: forgets its cookie and shows the sign-in page. */
export async function GET() {
  (await cookies()).delete(DEMO_COOKIE);
  redirect("/control/sign-in");
}
