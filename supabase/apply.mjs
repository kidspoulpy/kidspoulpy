import { Pool } from 'pg';
import { readFileSync } from 'node:fs';
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
try {
 await pool.query(readFileSync('supabase/migrations/0001_store.sql','utf8'));
 await pool.query(readFileSync('supabase/migrations/0002_ezfy_webhook_events.sql','utf8'));
 await pool.query(readFileSync('supabase/migrations/0003_ironpay_transactions.sql','utf8'));
 await pool.query(readFileSync('supabase/migrations/0004_user_profiles.sql','utf8'));
 await pool.query('CREATE INDEX IF NOT EXISTS orders_user_created_idx ON public.orders(uid,created DESC)');
 await pool.query('GRANT USAGE ON SCHEMA public TO service_role');
 await pool.query('GRANT ALL ON public.users,public.sessions,public.orders,public.attempts,public.payment_attempts,public.ezfy_webhook_events,public.payment_transactions,public.user_profiles TO service_role');
 console.log('Supabase schema is ready for Poulpy.');
} finally { await pool.end(); }
