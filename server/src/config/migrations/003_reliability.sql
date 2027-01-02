-- A unique tie-breaker makes keyset pagination stable even for identical timestamps.
CREATE INDEX bookings_history ON bookings(user_id, booked_at DESC, id DESC) INCLUDE (status,total_amount);
-- The UNIQUE constraints already create equivalent indexes.
DROP INDEX IF EXISTS idx_users_email;
DROP INDEX IF EXISTS idx_payments_idempotency_key;

-- Event and reservation share one commit. Delivery is at least once. The inbox
-- makes the simulated notification a single durable effect even after replay.
CREATE TABLE outbox_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL REFERENCES bookings(id),
 kind text NOT NULL CHECK(kind IN ('send-confirmation','send-cancellation')),
 trace jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 next_attempt timestamptz NOT NULL DEFAULT now(),
 attempts int NOT NULL DEFAULT 0,
 delivered_at timestamptz,
 dead_at timestamptz,
 reason text,
 UNIQUE(booking_id, kind)
);
CREATE INDEX outbox_due ON outbox_events(next_attempt) WHERE delivered_at IS NULL AND dead_at IS NULL;
CREATE TABLE notification_inbox (
 event_id uuid PRIMARY KEY REFERENCES outbox_events(id),
 received_at timestamptz DEFAULT now()
);

-- The local provider uses a separate transaction. Capture can succeed while
-- the subsequent seat transaction fails, just like a remote payment provider.
CREATE TABLE sandbox_charges (
 booking_id uuid PRIMARY KEY REFERENCES bookings(id),
 request_key text NOT NULL UNIQUE,
 amount numeric(10,2) NOT NULL CHECK(amount>0),
 state text NOT NULL CHECK(state IN ('captured','refund_pending','refunded')),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE gateway_receipts(event_id uuid PRIMARY KEY, booking_id uuid NOT NULL REFERENCES bookings(id), received_at timestamptz DEFAULT now());
CREATE TABLE used_refresh_tokens(token_id uuid PRIMARY KEY, expires_at timestamptz NOT NULL);

-- An append-only, partitioned history. Hash partitioning by entity keeps one
-- reservation's transitions together. No password, email or token is copied.
CREATE TABLE audit_log (
 entity_id text NOT NULL, event_id uuid DEFAULT gen_random_uuid(),
 entity text NOT NULL, action text NOT NULL, old_state text, new_state text,
 actor text, trace_id text, happened_at timestamptz DEFAULT clock_timestamp(),
 PRIMARY KEY(entity_id,event_id)
) PARTITION BY HASH(entity_id);
DO $$ BEGIN
 FOR i IN 0..3 LOOP
 EXECUTE format('CREATE TABLE audit_log_%s PARTITION OF audit_log FOR VALUES WITH (modulus 4, remainder %s)',i,i);
 END LOOP;
END $$;
CREATE INDEX audit_history ON audit_log(entity_id,happened_at);
CREATE FUNCTION audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE before_row jsonb := to_jsonb(OLD); after_row jsonb := to_jsonb(NEW);
BEGIN
 INSERT INTO audit_log(entity_id,entity,action,old_state,new_state,actor,trace_id)
 VALUES(COALESCE(after_row->>'id',before_row->>'id'),TG_TABLE_NAME,TG_OP,
 COALESCE(before_row->>'status',before_row->>'is_active'),
 COALESCE(after_row->>'status',after_row->>'is_active'),
 nullif(current_setting('showtime.actor',true),''),
 nullif(current_setting('showtime.trace',true),''));
 RETURN NULL;
END $$;
CREATE TRIGGER track_booking AFTER INSERT OR UPDATE OR DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION audit_change();
CREATE TRIGGER track_payment AFTER INSERT OR UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION audit_change();
CREATE TRIGGER track_movie AFTER INSERT OR UPDATE OR DELETE ON movies FOR EACH ROW EXECUTE FUNCTION audit_change();
CREATE FUNCTION prevent_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit records are append only'; END $$;
CREATE TRIGGER protect_history BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();
