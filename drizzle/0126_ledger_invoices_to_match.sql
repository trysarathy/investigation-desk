-- v4 P3 (B101): a person can add the open invoices read from the accounting system to matching. The provenance rule of
-- 0041 stays as it was for every table and file; one case is added, for invoices only: a row may come from an imported
-- ledger-invoices file when it is an exact copy (entity, number, currency, amount, row, uploader) of an invoice stored
-- from that file, which is open and wholly unpaid. Same function otherwise, copied from 0041.
CREATE OR REPLACE FUNCTION check_upload_provenance_statement() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  msg text;
  allowed text[] := CASE TG_TABLE_NAME WHEN 'invoices' THEN ARRAY['orders_invoices', 'provider_export']
    WHEN 'settlement_batches' THEN ARRAY['settlement_report'] WHEN 'settlement_batch_lines' THEN ARRAY['settlement_report']
    WHEN 'bank_lines' THEN ARRAY['bank_statement'] WHEN 'ledger_invoices' THEN ARRAY['ledger_invoices']
    WHEN 'settlement_payment_lines' THEN ARRAY['settlement_payments'] ELSE ARRAY['provider_export'] END;
  m_line_upload constant text := 'an imported statement line names its upload';
  m_claim constant text := 'a transfer claimed by a provider file is recorded from its upload, unconfirmed and not final';
  m_provenance constant text := 'a row comes from a confirmed upload of a matching file type, with that upload''s provenance';
  m_second constant text := 'maker-checker: a statement line is written only after a second person confirmed its upload';
  m_ledger constant text := 'an invoice from the accounting system is a copy of a whole, open, unpaid invoice that was read from it';
  m_source constant text := 'a transfer from a provider file is a provider claim (source provider_export)';
BEGIN
  -- One query per table (only the branch for this trigger's table is ever planned, so each names only its own
  -- columns). Each CASE is the rc7 per-row rule in the same order; "upload" is the row's upload in its organisation.
  IF TG_TABLE_NAME = 'bank_lines' THEN
    SELECT c.m INTO msg FROM (SELECT CASE
        WHEN n.source = 'file_import' AND n.upload_id IS NULL THEN m_line_upload
        WHEN n.upload_id IS NULL THEN NULL
        WHEN u.id IS NULL OR u.status <> 'confirmed' OR NOT (u.file_type = ANY (allowed)) OR n.uploaded_by IS DISTINCT FROM u.uploaded_by
          OR n.mapping_template_id IS DISTINCT FROM u.template_id OR n.mapping_template_version IS DISTINCT FROM u.template_version THEN m_provenance
        WHEN n.source <> 'file_import' OR u.confirmed_by IS NULL OR u.confirmed_by = u.uploaded_by THEN m_second
      END AS m FROM new_rows n LEFT JOIN public.uploads u ON u.org_id = n.org_id AND u.id = n.upload_id) c WHERE c.m IS NOT NULL LIMIT 1;
  ELSIF TG_TABLE_NAME = 'chain_transfers' THEN
    SELECT c.m INTO msg FROM (SELECT CASE
        WHEN n.source = 'provider_export' AND (n.upload_id IS NULL OR n.finalised OR n.confirmations <> 0) THEN m_claim
        WHEN n.upload_id IS NULL THEN NULL
        WHEN u.id IS NULL OR u.status <> 'confirmed' OR NOT (u.file_type = ANY (allowed)) OR n.uploaded_by IS DISTINCT FROM u.uploaded_by
          OR n.mapping_template_id IS DISTINCT FROM u.template_id OR n.mapping_template_version IS DISTINCT FROM u.template_version THEN m_provenance
        WHEN n.source <> 'provider_export' THEN m_source
      END AS m FROM new_rows n LEFT JOIN public.uploads u ON u.org_id = n.org_id AND u.id = n.upload_id) c WHERE c.m IS NOT NULL LIMIT 1;
  ELSIF TG_TABLE_NAME = 'ledger_invoices' OR TG_TABLE_NAME = 'settlement_payment_lines' THEN
    SELECT c.m INTO msg FROM (SELECT CASE
        WHEN n.upload_id IS NULL THEN NULL
        WHEN u.id IS NULL OR u.status <> 'confirmed' OR NOT (u.file_type = ANY (allowed)) OR n.uploaded_by IS DISTINCT FROM u.uploaded_by
          OR n.mapping_template_id IS DISTINCT FROM u.template_id OR n.mapping_template_version IS DISTINCT FROM u.template_version
          OR n.entity_id IS DISTINCT FROM u.entity_id THEN m_provenance
      END AS m FROM new_rows n LEFT JOIN public.uploads u ON u.org_id = n.org_id AND u.id = n.upload_id) c WHERE c.m IS NOT NULL LIMIT 1;
  ELSIF TG_TABLE_NAME = 'invoices' THEN
    SELECT c.m INTO msg FROM (SELECT CASE
        WHEN n.upload_id IS NULL THEN NULL
        WHEN u.file_type = 'ledger_invoices' THEN CASE WHEN u.status = 'normalised' AND n.status = 'open' AND EXISTS (SELECT 1 FROM public.ledger_invoices l
            WHERE l.org_id = n.org_id AND l.entity_id = n.entity_id AND l.invoice_number = n.order_id AND l.upload_id = n.upload_id AND l.source_row = n.source_row AND l.uploaded_by = n.uploaded_by
              AND l.status = 'open' AND l.currency = n.currency AND l.total_minor = n.amount_minor AND coalesce(l.amount_paid_minor, 0) = 0 AND coalesce(l.amount_due_minor, l.total_minor) = l.total_minor) THEN NULL ELSE m_ledger END
        WHEN u.id IS NULL OR u.status <> 'confirmed' OR NOT (u.file_type = ANY (allowed)) OR n.uploaded_by IS DISTINCT FROM u.uploaded_by
          OR n.mapping_template_id IS DISTINCT FROM u.template_id OR n.mapping_template_version IS DISTINCT FROM u.template_version THEN m_provenance
      END AS m FROM new_rows n LEFT JOIN public.uploads u ON u.org_id = n.org_id AND u.id = n.upload_id) c WHERE c.m IS NOT NULL LIMIT 1;
  ELSE
    SELECT c.m INTO msg FROM (SELECT CASE
        WHEN n.upload_id IS NULL THEN NULL
        WHEN u.id IS NULL OR u.status <> 'confirmed' OR NOT (u.file_type = ANY (allowed)) OR n.uploaded_by IS DISTINCT FROM u.uploaded_by
          OR n.mapping_template_id IS DISTINCT FROM u.template_id OR n.mapping_template_version IS DISTINCT FROM u.template_version THEN m_provenance
      END AS m FROM new_rows n LEFT JOIN public.uploads u ON u.org_id = n.org_id AND u.id = n.upload_id) c WHERE c.m IS NOT NULL LIMIT 1;
  END IF;
  IF msg IS NOT NULL THEN RAISE EXCEPTION '%', msg USING ERRCODE = 'check_violation'; END IF;
  RETURN NULL;
END $$;
