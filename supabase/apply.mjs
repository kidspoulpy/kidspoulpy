import { Pool } from 'pg';
import { readFileSync } from 'node:fs';

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
try {
  await pool.query(readFileSync('supabase/migrations/0001_store.sql', 'utf8'));
  const columns = await pool.query(`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema='public' AND table_name IN ('users','sessions','orders','login_attempts','attempts','payment_attempts')
  `);
  const existing = new Set(columns.rows.map(row => `${row.table_name}.${row.column_name}`));
  const renames = [
    ['users','password_hash','hash'], ['sessions','token_hash','token'],
    ['sessions','user_id','uid'], ['sessions','expires_at','expiry'],
    ['orders','user_id','uid'], ['orders','total_cents','total'],
    ['orders','shipping_cents','shipping'], ['orders','created_at','created'],
    ['orders','payment_status','status'], ['orders','payment_id','payment'],
    ['orders','payment_method','method'], ['orders','shipping_updated_at','shipping_updated'],
    ['payment_attempts','pix_code','code']
  ];
  if (existing.has('login_attempts.bucket') && !existing.has('attempts.bucket')) {
    await pool.query('ALTER TABLE public.login_attempts RENAME TO attempts');
    await pool.query('ALTER TABLE public.attempts RENAME COLUMN attempt_count TO count');
    await pool.query('ALTER TABLE public.attempts RENAME COLUMN expires_at TO expiry');
  }
  for (const [table, from, to] of renames) {
    if (existing.has(`${table}.${from}`))
      await pool.query(`ALTER TABLE public.${table} RENAME COLUMN ${from} TO ${to}`);
  }
  await pool.query('GRANT USAGE ON SCHEMA public TO service_role');
  await pool.query('GRANT ALL ON public.users,public.sessions,public.orders,public.attempts,public.payment_attempts TO service_role');
  console.log('Supabase schema is ready for Poulpy.');
} finally {
  await pool.end();
}
