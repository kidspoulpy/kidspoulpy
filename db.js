import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false }, max: 5 });
const query = (sql, values = []) => pool.query(sql.replace(/\?/g, (_, offset) => `$${(sql.slice(0, offset).match(/\?/g) || []).length + 1}`), values);
export const db = {
  first: async (sql, ...values) => (await query(sql, values)).rows[0],
  all: async (sql, ...values) => (await query(sql, values)).rows,
  run: (sql, ...values) => query(sql, values)
};
