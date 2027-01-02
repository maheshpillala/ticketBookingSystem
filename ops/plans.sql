-- Run against a representative seeded database. Small tables can legitimately
-- use a sequential scan. Compare buffer reads as well as elapsed time.
EXPLAIN (ANALYZE, BUFFERS) SELECT id FROM bookings WHERE status='pending' AND expires_at<=now() LIMIT 200;
EXPLAIN (ANALYZE, BUFFERS) SELECT booked_at,id,status,total_amount FROM bookings
WHERE user_id=(SELECT user_id FROM bookings LIMIT 1) ORDER BY booked_at DESC,id DESC LIMIT 11;
SELECT indexrelname,idx_scan,pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes ORDER BY idx_scan DESC;
