-- Successful HTTP results live independently of Redis. Even if a response
-- cannot be saved, the booking transaction itself still enforces one payment.
CREATE TABLE response_replays (
 slot text PRIMARY KEY, fingerprint text NOT NULL, status int NOT NULL,
 body jsonb NOT NULL, expires_at timestamptz NOT NULL DEFAULT now()+interval '24 hours'
);
CREATE INDEX response_replay_expiry ON response_replays(expires_at);
CREATE INDEX sandbox_reconciliation ON sandbox_charges(booking_id) WHERE state IN ('captured','refund_pending');
