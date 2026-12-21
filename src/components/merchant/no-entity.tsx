import Link from "next/link";
import { can, type AppRole } from "@/server/authz";
import { Empty } from "./ui";

/** v4 P3: a screen with no company added yet says what to do next, instead of stopping there. */
export function NoEntity({ role }: { role: AppRole }) {
  return (
    <Empty>
      Your company is not added yet.{" "}
      {can(role, "manage_members")
        ? <><Link href="/control/merchant/setup?step=entities">Add it in Setup</Link>, or follow </>
        : <>An Admin of your organisation adds it. See </>}
      <Link href="/control/merchant/getting-started">How to get started</Link>.
    </Empty>
  );
}
