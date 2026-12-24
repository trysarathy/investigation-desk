-- v4 M7 part 9 (founder brief §1, M7: more networks on one adapter), decision B174. APPROVAL-ONLY: the scheduled pass
-- may follow Solana wallets too, behind Solana's network switch AND its own stream switch (CLEARLINE_CHAIN_SOLANA=1 and
-- CLEARLINE_CHAIN_STREAM_SOLANA=1, both off until the founder turns them on), with a cap on reads per span (B174).
--   * chain_streams_due (the three-argument form of B172, 0140) adds 'solana' to the networks it may return; it still
--     returns only wallets of the networks the caller says are on.
--   * the two-argument chain_streams_due is NOT changed (still without TRON or Solana) for code running an older release.
--   * entity_wallets and prov_add_entity_wallet are NOT changed: nobody can list a Solana wallet in the app yet.
-- Clearline reads these addresses on chain; it never holds keys or moves funds.
CREATE OR REPLACE FUNCTION chain_streams_due(p_at timestamp with time zone, p_limit integer, p_networks text[]) RETURNS TABLE (org_id uuid, wallet_id uuid, network text, acting_user text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT w.org_id, w.id, w.network, (SELECT min(m.user_id) FROM public.organization_memberships m WHERE m.org_id = w.org_id AND m.role IN ('payment_ops', 'finance') AND m.revoked_at IS NULL AND NOT m.entity_scoped)
    FROM public.entity_wallets w
    JOIN public.organizations o ON o.id = w.org_id AND o.data_mode = 'live'
    LEFT JOIN public.chain_stream_tries c ON c.org_id = w.org_id AND c.wallet_id = w.id
   WHERE w.status = 'active' AND w.network IN ('base', 'arbitrum_one', 'ethereum', 'polygon', 'tron', 'solana') AND w.network = ANY (coalesce(p_networks, '{}'::text[]))
     AND (c.next_try_at IS NULL OR c.next_try_at <= p_at)
     AND NOT EXISTS (SELECT 1 FROM public.self_serve_orgs s WHERE s.org_id = w.org_id AND (s.suspended_at IS NOT NULL OR s.deleted_at IS NOT NULL))
   ORDER BY coalesce(c.next_try_at, w.created_at), w.id LIMIT greatest(least(p_limit, 100), 1)
$$;
--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION chain_streams_due(timestamp with time zone, integer, text[]) TO clearline_jobs;
