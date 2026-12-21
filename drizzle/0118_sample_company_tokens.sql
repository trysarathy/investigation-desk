-- v4 M4: two more token contracts, for a SAMPLE COMPANY only (organizations.data_mode 'sample_company', fictional data).
-- Nothing changes for any other workspace: row-level security hides a sample_only row unless the organisation of the
-- current context is a sample company, so a live workspace still knows TRON and Ethereum tokens only. Base and Solana stay
-- disabled in network_config; the server switches them on in memory for a sample company (src/server/network-config.ts).
-- Contracts: Circle, https://developers.circle.com/stablecoins/usdc-contract-addresses (native USDC, 6 decimals).
ALTER TABLE token_config ADD COLUMN sample_only boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE token_config ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY token_config_read ON token_config FOR SELECT TO clearline_app
  USING (NOT sample_only OR public.is_sample_company(public.app_org_id()));
--> statement-breakpoint
INSERT INTO token_config (network, contract, symbol, decimals, sample_only) VALUES
  ('base', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USDC', 6, true),
  ('solana', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 'USDC', 6, true)
ON CONFLICT DO NOTHING;
