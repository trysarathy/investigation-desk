/**
 * v4 P1: the names the public demo shares between the middleware, the server and the screens. No secrets, no I/O.
 * "Explore the demo workspace" opens the current sample company read only, with no account (src/server/public-demo.ts).
 */
export const DEMO_PATH = "/control/demo";
export const DEMO_LEAVE_PATH = "/control/demo/leave";
/** Exact paths only: nothing else becomes public. */
export const DEMO_PATHS: readonly string[] = [DEMO_PATH, DEMO_LEAVE_PATH];
export const DEMO_COOKIE = "clearline.demo";
/** The service account every visitor shares (drizzle/0122). It has no password and can never sign in. */
export const DEMO_VISITOR_ID = "svc-demo-visitor";
export const DEMO_LABEL = "Demo workspace · sample data";
export const DEMO_READ_ONLY = "This is the read-only demo workspace, so nothing can be changed here. Create your own workspace to use this.";
export const isDemoVisitor = (who: { userId: string }): boolean => who.userId === DEMO_VISITOR_ID;
