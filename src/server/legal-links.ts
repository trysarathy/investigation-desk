/**
 * v1/self-serve part 4: whether the signed-in and signed-out Control screens show the "Terms (draft)" and
 * "Privacy (draft)" footer links. DECISION: only with self sign-up on (CLEARLINE_SELF_SIGNUP=1), so a deployment without
 * it looks exactly as before. The pages themselves (/terms, /privacy) are always reachable on a Control deployment, with
 * or without the flag. To show the links everywhere, make this return true; it is the only switch.
 */
export function legalLinksShown(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.CLEARLINE_SELF_SIGNUP === "1";
}
