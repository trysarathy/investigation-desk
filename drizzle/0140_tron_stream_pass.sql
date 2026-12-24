-- v4 M7 part 7 (founder brief §1, M7: more networks on one adapter), decision B172. APPROVAL-ONLY: the scheduled pass
-- can follow TRON wallets too, behind its own switch (CLEARLINE_CHAIN_STREAM_TRON=1, off until the founder turns it on).
--   * chain_streams_due takes the networks that are on in this deployment and returns only their wallets, so a wallet
--     of a network that is off (TRON and Ethereum wallets exist in real workspaces already) never takes one of the
--     places ahead of a wallet that can be read. TRON joins the networks it may return.
--   * the two-argument chain_streams_due stays, unchanged, for code still running the previous release; a later
--     migration drops it once no release names it (expand, then contract).
--   * entity_wallets and prov_add_entity_wallet are NOT changed.
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
CREATE OR REPLACE FUNCTION chain_streams_due(p_at timestamp with time zone, p_limit integer, p_networks text[]) RETURNS TABLE (org_id uuid, wallet_id uuid, network text, acting_user text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT w.org_id, w.id, w.network, (SELECT min(m.user_id) FROM public.organization_memberships m WHERE m.org_id = w.org_id AND m.role IN ('payment_ops', 'finance') AND m.revoked_at IS NULL AND NOT m.entity_scoped)
    FROM public.entity_wallets w
    JOIN public.organizations o ON o.id = w.org_id AND o.data_mode = 'live'
    LEFT JOIN public.chain_stream_tries c ON c.org_id = w.org_id AND c.wallet_id = w.id
   WHERE w.status = 'active' AND w.network IN ('base', 'arbitrum_one', 'ethereum', 'polygon', 'tron') AND w.network = ANY (coalesce(p_networks, '{}'::text[]))
     AND (c.next_try_at IS NULL OR c.next_try_at <= p_at)
     AND NOT EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.org_id = w.org_id AND (s.suspended_at IS NOT NULL OR s.deleted_at IS NOT NULL))
   ORDER BY coalesce(c.next_try_at, w.created_at), w.id LIMIT greatest(least(p_limit, 100), 1)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer, text[]) TO clearline_jobs;
