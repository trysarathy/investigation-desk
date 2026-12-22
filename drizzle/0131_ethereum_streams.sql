-- v4 M7 part 2 (founder brief §1, M7: more networks on one adapter). APPROVAL-ONLY: Ethereum joins Base and Arbitrum
-- One on the continuous chain reader, through the same EVM adapter (decision B118).
--   * chain_streams_due also returns due Ethereum wallets. entity_wallets already takes Ethereum (since v1), and the
--     setup path already adds Ethereum wallets, so nothing else changes here.
--   * The pass reads them only where the deployment turns it on (CLEARLINE_CHAIN_LIVE=1, CLEARLINE_CHAIN_STREAM_ETHEREUM=1
--     and ETHEREUM_RPC_URL); elsewhere an Ethereum wallet waits untouched, exactly as before this migration.
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
CREATE OR REPLACE FUNCTION chain_streams_due(p_at timestamp with time zone, p_limit integer) RETURNS TABLE (org_id uuid, wallet_id uuid, network text, acting_user text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT w.org_id, w.id, w.network, (SELECT min(m.user_id) FROM public.organization_memberships m WHERE m.org_id = w.org_id AND m.role IN ('payment_ops', 'finance') AND m.revoked_at IS NULL AND NOT m.entity_scoped)
    FROM public.entity_wallets w
    JOIN public.organizations o ON o.id = w.org_id AND o.data_mode = 'live'
    LEFT JOIN public.chain_stream_tries c ON c.org_id = w.org_id AND c.wallet_id = w.id
   WHERE w.status = 'active' AND w.network IN ('base', 'arbitrum_one', 'ethereum') AND (c.next_try_at IS NULL OR c.next_try_at <= p_at)
     AND NOT EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.org_id = w.org_id AND (s.suspended_at IS NOT NULL OR s.deleted_at IS NOT NULL))
   ORDER BY coalesce(c.next_try_at, w.created_at), w.id LIMIT greatest(least(p_limit, 100), 1)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer) TO clearline_jobs;
