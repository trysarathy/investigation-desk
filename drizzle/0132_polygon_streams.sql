-- v4 M7 part 3 (founder brief §1, M7: more networks on one adapter). APPROVAL-ONLY: Polygon PoS joins Base, Arbitrum
-- One and Ethereum on the continuous chain reader, through the same EVM adapter (decision B119).
--   * entity_wallets may hold a Polygon wallet (0x + 40 lowercase hex, never the zero address), exactly like Base.
--     prov_add_entity_wallet is NOT changed: it still takes Ethereum and TRON only, so nobody can add a Polygon wallet
--     until the founder turns the network on for real workspaces (same rule as Base, B85, and Arbitrum One, B117).
--   * chain_streams_due also returns due Polygon wallets; the pass reads each with its own network's source.
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
ALTER TABLE "entity_wallets" DROP CONSTRAINT "entity_wallets_network_chk";
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_network_chk" CHECK ("network" in ('ethereum','tron','base','arbitrum_one','polygon'));
--> statement-breakpoint
ALTER TABLE "entity_wallets" DROP CONSTRAINT "entity_wallets_address_chk";
--> statement-breakpoint
ALTER TABLE "entity_wallets" ADD CONSTRAINT "entity_wallets_address_chk" CHECK (("network" in ('ethereum','base','arbitrum_one','polygon') AND "address" ~ '^0x[0-9a-f]{40}$' AND "address" <> '0x0000000000000000000000000000000000000000')
  OR ("network" = 'tron' AND "address" ~ '^T[1-9A-HJ-NP-Za-km-z]{33}$'));
--> statement-breakpoint
CREATE OR REPLACE FUNCTION chain_streams_due(p_at timestamp with time zone, p_limit integer) RETURNS TABLE (org_id uuid, wallet_id uuid, network text, acting_user text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT w.org_id, w.id, w.network, (SELECT min(m.user_id) FROM public.organization_memberships m WHERE m.org_id = w.org_id AND m.role IN ('payment_ops', 'finance') AND m.revoked_at IS NULL AND NOT m.entity_scoped)
    FROM public.entity_wallets w
    JOIN public.organizations o ON o.id = w.org_id AND o.data_mode = 'live'
    LEFT JOIN public.chain_stream_tries c ON c.org_id = w.org_id AND c.wallet_id = w.id
   WHERE w.status = 'active' AND w.network IN ('base', 'arbitrum_one', 'ethereum', 'polygon') AND (c.next_try_at IS NULL OR c.next_try_at <= p_at)
     AND NOT EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.org_id = w.org_id AND (s.suspended_at IS NOT NULL OR s.deleted_at IS NOT NULL))
   ORDER BY coalesce(c.next_try_at, w.created_at), w.id LIMIT greatest(least(p_limit, 100), 1)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer) TO clearline_jobs;
