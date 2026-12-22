import d from "./developers.module.css";

/**
 * v4 M5 (mockup 07-developers): the three tabs under the Developers title. API keys and Webhooks are the two parts of the
 * Developers page (Webhooks jumps to its section); Logs is its own page (B121).
 */
export function DeveloperTabs({ current, keys, hooks }: { current: "keys" | "logs"; keys?: number; hooks?: number }) {
  const tab = (href: string, label: string, n: number | undefined, on: boolean, testId: string) => (
    <li><a href={href} className={d.tab} aria-current={on ? "page" : undefined} data-testid={testId}>{label}{n !== undefined ? <span className={d.tabCount}> {n}</span> : null}</a></li>
  );
  return (
    <nav aria-label="Developers sections" className={d.tabs}>
      <ul>
        {tab("/control/merchant/developers", "API keys", keys, current === "keys", "dev-tab-keys")}
        {tab("/control/merchant/developers#webhooks", "Webhooks", hooks, false, "dev-tab-webhooks")}
        {tab("/control/merchant/developers/logs", "Logs", undefined, current === "logs", "dev-tab-logs")}
      </ul>
    </nav>
  );
}
