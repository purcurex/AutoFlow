-- HyperZone 2026-12-06 upgrade: read-only checks, no DDL or business writes.
-- Execute in the application's ACTUAL database before and after migration.
-- With psql: psql -X -v ON_ERROR_STOP=1 -f deployment/database/upgrade-preflight-20261206.sql
BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout='30s';
SET LOCAL lock_timeout='3s';
SELECT current_database() database_name,current_user database_user,inet_server_addr() server_address,inet_server_port() server_port,current_setting('search_path') search_path;

-- Missing relations must be empty after upgrade. Extra production tables are retained.
WITH expected(name) AS (VALUES
('public.ad_creatives'),
('public.ai_outreach_conversations'),
('public.ai_outreach_messages'),
('public.ai_prompt_bindings'),
('public.ai_prompt_templates'),
('public.audit_events'),
('public.crm_activities'),
('public.crm_customer_binding_audit'),
('public.crm_customer_initializations'),
('public.crm_customer_refs'),
('public.crm_opportunity_leads'),
('public.fop_handoffs'),
('public.hz_fop_action_requests'),
('public.hz_fop_action_targets'),
('public.hz_fop_allocation_line_details'),
('public.hz_fop_allocations'),
('public.hz_fop_api_budgets'),
('public.hz_fop_bootstrap_batches'),
('public.hz_fop_bootstrap_pages'),
('public.hz_fop_collected_analytics_facts'),
('public.hz_fop_collected_batches'),
('public.hz_fop_collected_chains'),
('public.hz_fop_collected_customer_registrations'),
('public.hz_fop_collected_entities'),
('public.hz_fop_collected_orders'),
('public.hz_fop_collected_stock_consumptions'),
('public.hz_fop_companies'),
('public.hz_fop_connections'),
('public.hz_fop_datasets'),
('public.hz_fop_delivery_notices'),
('public.hz_fop_directory_snapshots'),
('public.hz_fop_dispatches'),
('public.hz_fop_document_packages'),
('public.hz_fop_document_relations'),
('public.hz_fop_employee_bindings'),
('public.hz_fop_exception_dirty'),
('public.hz_fop_exception_marks'),
('public.hz_fop_exception_versions'),
('public.hz_fop_export_items'),
('public.hz_fop_export_jobs'),
('public.hz_fop_financial_line_details'),
('public.hz_fop_fulfillment_orders'),
('public.hz_fop_inbound_bills'),
('public.hz_fop_inventory_balances'),
('public.hz_fop_inventory_line_details'),
('public.hz_fop_manual_sync_requests'),
('public.hz_fop_manual_sync_subscriptions'),
('public.hz_fop_openapi_tokens'),
('public.hz_fop_order_flags'),
('public.hz_fop_order_line_details'),
('public.hz_fop_order_packages'),
('public.hz_fop_order_relation_paths'),
('public.hz_fop_outbound_bills'),
('public.hz_fop_package_lines'),
('public.hz_fop_payments'),
('public.hz_fop_platform_orders'),
('public.hz_fop_procurement_line_details'),
('public.hz_fop_projection_dependencies'),
('public.hz_fop_purchase_orders'),
('public.hz_fop_purchase_requisitions'),
('public.hz_fop_purchase_returns'),
('public.hz_fop_receipt_adjustments'),
('public.hz_fop_receipt_notices'),
('public.hz_fop_receipts'),
('public.hz_fop_reconciliation_runs'),
('public.hz_fop_reference_items'),
('public.hz_fop_refresh_requests'),
('public.hz_fop_relation_dirty_sources'),
('public.hz_fop_relation_refresh'),
('public.hz_fop_resource_grants'),
('public.hz_fop_return_line_details'),
('public.hz_fop_rma_orders'),
('public.hz_fop_source_documents'),
('public.hz_fop_source_lines'),
('public.hz_fop_stock_consumptions'),
('public.hz_fop_stock_orders'),
('public.hz_fop_sync_barriers'),
('public.hz_fop_sync_commit_groups'),
('public.hz_fop_sync_event_requirements'),
('public.hz_fop_sync_events'),
('public.hz_fop_sync_issues'),
('public.hz_fop_sync_runs'),
('public.hz_fop_sync_streams'),
('public.hz_fop_sync_tasks'),
('public.hz_fop_timestamp_documents'),
('public.hz_fop_timestamp_pages'),
('public.hz_fop_timestamp_projection_tasks'),
('public.hz_fop_timestamp_runs'),
('public.hz_fop_timestamp_state'),
('public.hz_fop_tracking_events'),
('public.hz_fop_tracking_numbers'),
('public.hz_fop_workbench_memberships'),
('public.hz_fop_workbench_order_lines'),
('public.hz_fop_workbench_orders'),
('public.hz_fop_workbench_procurement_demands'),
('public.hz_fop_workbench_purchase_allocations'),
('public.hz_fop_workbench_receipt_notices'),
('public.lead_contacts'),
('public.lead_scores'),
('public.leads'),
('public.local_opportunities'),
('public.local_opportunity_follow_ups'),
('public.organization_employees'),
('public.organization_nodes'),
('public.outreach_draft_versions'),
('public.outreach_tasks'),
('public.quotation_versions'),
('public.quotations'),
('public.shopify_stores'),
('public.sourcing_offers'),
('public.sourcing_search_pages'),
('public.sourcing_searches'),
('public.sourcing_suppliers'),
('public.typeorm_migrations'),
('public.users'),
('public.workflow_jobs'),
('public.workflow_leads'),
('public.workflow_runs'),
('public.workflow_steps'),
('hz_workbench_read.hz_fop_collected_analytics_facts'),
('hz_workbench_read.hz_fop_collected_batches'),
('hz_workbench_read.hz_fop_collected_chains'),
('hz_workbench_read.hz_fop_collected_customer_registrations'),
('hz_workbench_read.hz_fop_collected_entities'),
('hz_workbench_read.hz_fop_collected_orders'),
('hz_workbench_read.hz_fop_collected_stock_consumptions'),
('hz_workbench_read.hz_fop_document_relations'),
('hz_workbench_read.hz_fop_exception_versions'),
('hz_workbench_read.hz_fop_fulfillment_orders'),
('hz_workbench_read.hz_fop_order_relation_paths'),
('hz_workbench_read.hz_fop_source_documents'),
('hz_workbench_read.hz_fop_source_lines'),
('hz_workbench_read.hz_fop_stock_orders'),
('hz_workbench_read.publications'),
('public.crm_customer_directory'))
SELECT name AS missing_relation FROM expected WHERE to_regclass(name) IS NULL ORDER BY name;

-- Names are authoritative; the total count alone does not prove migration completeness.
DO $check$
DECLARE missing text;
BEGIN
 IF to_regclass('public.typeorm_migrations') IS NULL THEN
  RAISE NOTICE 'migration_ledger_missing: stop and verify database/baseline';
 ELSE
  FOR missing IN EXECUTE $sql$WITH expected(name) AS (VALUES
('BaselineLegacySchema1784700000000'),
('AddAutoFlowCoreEntities1784700060000'),
('AlignP1Contracts1784709000000'),
('AddLeadDiscoveryLinks1784709060000'),
('AddDiscoveryEvidence1784710000000'),
('AddWorkflowExecutionGuards1784711000000'),
('FixLeadScoreUniqueIndex1784711060000'),
('AddWorkflowJobQueue1784712000000'),
('AddDiscoveryVerificationEvidence1784713000000'),
('AddQuotationSnapshots1784714000000'),
('AddFopHandoffs1784715000000'),
('AddOutreachDeliveryContext1784716000000'),
('AddAuditEvents1784717000000'),
('AddShopifyProspectingEvidence1784718000000'),
('AddUserDisplayIds1784719000000'),
('AddOutreachTemplateOptions1784720000000'),
('AddAiPromptTemplates1784721000000'),
('AddWorkflowRevisionLifecycle1784722000000'),
('AddAiOutreachConversations1784723000000'),
('AddAlibaba1688Sourcing1784724000000'),
('AddLeadPoolWorkflowOrdering1784725000000'),
('AddOutreachOtherChannel1784726000000'),
('AddOwnerScopedWorkflowDisplayIds1784727000000'),
('AddWorkbenchRoles1784728000000'),
('AddAlibaba1688SourcingPagination1784728000000'),
('AddSourcingOfferProductFingerprint1784729000000'),
('AddFopUserBindings1784729000000'),
('AddSourcingResponseCacheMetadata1784730000000'),
('AddOrganizationSandbox1784730000000'),
('AddSourcingResultLimit1784731000000'),
('AddBusinessDataScopes1784731000000'),
('SeparateManagementAndBusinessAccess1784732000000'),
('AddChartPermissions1784733000000'),
('LinkEmployeeAccounts1784734000000'),
('ManageOrganizationMembers1784735000000'),
('CompanyDirectoryAccess1793200000000'),
('LinkDirectoryAdministrator1793200001000'),
('CompanyDirectoryAllWorkbenches1793200002000'),
('VerifiedFopEmployeeBindings1793233000000'),
('AddDataDisplayScope1794300000000'),
('DefaultManagerDisplayToSelf1794300001000'),
('QualifyChartPermissionValidator1794393000000'),
('AddWorkbenchSchemeA1794393001000'),
('RemoveDepartedRuth1794398400000'),
('WorkbenchDemandSyncPolicy1794402000000'),
('WorkbenchReceiptNotices1794403000000'),
('WorkbenchConfirmedSources1794405000000'),
('WorkbenchPackageTracking1794406000000'),
('WorkbenchTrackingLifecycle1794407000000'),
('WorkbenchPurchaseSalesNumber1794408000000'),
('WorkbenchSnapshotStaging1794410000000'),
('WorkbenchCollectedOrders1794411000000'),
('CollectedEntities1794480000000'),
('CollectedAllocationOrderIndex1794481000000'),
('CollectedAnalyticsFacts1794500000000'),
('CollectedBusinessChain1794580000000'),
('BusinessChainRelationIndexes1794581000000'),
('TimestampQueryReplica1794770000000'),
('CollectedCustomerRegistrations1794830000000'),
('CollectedUnpaidIndex1794831000000'),
('CollectedOrderNumberIndex1794909000000'),
('WorkbenchOutboundException1794967200000'),
('CollectedExceptionCandidates1794975000000'),
('PersistedExceptionState1794980000000'),
('ProcurementDataExceptions1794981000000'),
('TrustPurchaseOrderNumber1794982000000'),
('AllocationOutboundGate1794983000000'),
('InboundCandidateIndex1794984000000'),
('PurchasePaymentStates1794985000000'),
('PhysicalBusinessClassification1794986000000'),
('ExceptionCommitProbe1794987000000'),
('ExceptionAuditRemediation1794988000000'),
('ExceptionReceiptDateQuality1794989000000'),
('LeadRegistration1795060000000'),
('LocalOpportunities1795061000000'),
('RetireLegacyBusinessRecords1795062000000'),
('CollectedStockConsumptions1795063000000'),
('AutomaticRelations1795560000000'),
('FopApiBudgets1795650000000'),
('FopOpenApiTokenCache1795651000000'),
('SampleOrderReceiptPolicy1796100000000'),
('ManualCollectedSync1796340000000'),
('SharedProxyDirectory1796350000000'),
('MergedCollectedSync1796430000000'),
('ExpireCollectedSyncQueue1796431000000'),
('PublishedWorkbenchReads1796510000000'),
('CrmCustomerBinding1796600000000'))
   SELECT e.name FROM expected e LEFT JOIN public.typeorm_migrations m ON m.name=e.name WHERE m.name IS NULL ORDER BY e.name$sql$
  LOOP RAISE NOTICE 'pending_migration: %',missing; END LOOP;
 END IF;
END $check$;

-- New opportunity columns: both rows must report true.
SELECT column_name,EXISTS(SELECT 1 FROM information_schema.columns c WHERE c.table_schema='public' AND c.table_name='local_opportunities' AND c.column_name=x.column_name AND c.data_type=x.data_type) present_with_expected_type
FROM (VALUES ('customer_id','uuid'),('customer_store_id','text')) x(column_name,data_type);
SELECT to_regprocedure('public.crm_register_customer_ref()') AS customer_reference_function;
SELECT tgname,tgenabled FROM pg_trigger WHERE tgrelid=to_regclass('public.hz_fop_collected_customer_registrations') AND tgname='crm_customer_ref_sync';

-- Source/published table columns must match (published tables deliberately omit source triggers/FKs).
WITH expected(table_name) AS (VALUES
('hz_fop_collected_analytics_facts'),
('hz_fop_collected_batches'),
('hz_fop_collected_chains'),
('hz_fop_collected_customer_registrations'),
('hz_fop_collected_entities'),
('hz_fop_collected_orders'),
('hz_fop_collected_stock_consumptions'),
('hz_fop_document_relations'),
('hz_fop_exception_versions'),
('hz_fop_fulfillment_orders'),
('hz_fop_order_relation_paths'),
('hz_fop_source_documents'),
('hz_fop_source_lines'),
('hz_fop_stock_orders')), a AS (
 SELECT e.table_name,c.attname,c.attnum,c.atttypid,c.atttypmod,c.attnotnull FROM expected e JOIN pg_attribute c ON c.attrelid=to_regclass('public.'||e.table_name) AND c.attnum>0 AND NOT c.attisdropped
), b AS (
 SELECT e.table_name,c.attname,c.attnum,c.atttypid,c.atttypmod,c.attnotnull FROM expected e JOIN pg_attribute c ON c.attrelid=to_regclass('hz_workbench_read.'||e.table_name) AND c.attnum>0 AND NOT c.attisdropped
)
SELECT coalesce(a.table_name,b.table_name) table_name,coalesce(a.attname,b.attname) column_name
FROM a FULL JOIN b USING(table_name,attname)
WHERE a.attnum IS DISTINCT FROM b.attnum OR a.atttypid IS DISTINCT FROM b.atttypid OR a.atttypmod IS DISTINCT FROM b.atttypmod OR a.attnotnull IS DISTINCT FROM b.attnotnull;
SELECT indexrelid::regclass::text invalid_index FROM pg_index WHERE NOT indisvalid OR NOT indisready;

-- Inspect active-batch blockers and initialized publications, without changing status flags.
DO $check$
DECLARE r record; n bigint; t text;
BEGIN
 IF to_regclass('public.hz_fop_collected_batches') IS NULL THEN RAISE NOTICE 'source_batch_table_missing'; RETURN; END IF;
 FOR r IN SELECT id,tenant_id,company_id,metadata FROM public.hz_fop_collected_batches WHERE state='active' LOOP
  RAISE NOTICE 'active_batch=% tenant=% company=% ownership_pending=% catalog_partial=% schedule=% entity_states=%',r.id,r.tenant_id,r.company_id,r.metadata->'timestampOwnershipPending',r.metadata->'catalogPartialPublication',r.metadata->'timestampSchedule'->'lastStatus',r.metadata->'timestampSync';
  RAISE NOTICE 'batch=% schedule_publication_pending=%',r.id,r.metadata->'timestampSchedule'->'publicationPending';
  IF to_regclass('hz_workbench_read.publications') IS NOT NULL THEN
   EXECUTE 'SELECT count(*) FROM hz_workbench_read.publications WHERE batch_id=$1' INTO n USING r.id;
   RAISE NOTICE 'batch=% publication_rows=% (expected 1)',r.id,n;
  END IF;
  FOREACH t IN ARRAY ARRAY['hz_fop_collected_orders','hz_fop_collected_entities','hz_fop_collected_analytics_facts','hz_fop_collected_customer_registrations','hz_fop_collected_stock_consumptions'] LOOP
   IF to_regclass('public.'||t) IS NOT NULL THEN
    EXECUTE format('SELECT count(*) FROM public.%I WHERE batch_id=$1',t) INTO n USING r.id;
    RAISE NOTICE 'batch=% source_table=% rows=%',r.id,t,n;
   END IF;
   IF to_regclass('hz_workbench_read.'||t) IS NOT NULL THEN
    EXECUTE format('SELECT count(*) FROM hz_workbench_read.%I WHERE batch_id=$1',t) INTO n USING r.id;
    RAISE NOTICE 'batch=% published_table=% rows=%',r.id,t,n;
   END IF;
  END LOOP;
 END LOOP;
 IF to_regclass('public.crm_customer_directory') IS NOT NULL THEN
  EXECUTE 'SELECT count(*) FROM public.crm_customer_directory WHERE owner_user_id IS NULL' INTO n;
  RAISE NOTICE 'customer_archives_without_usable_owner=%',n;
 END IF;
END $check$;
COMMIT;
