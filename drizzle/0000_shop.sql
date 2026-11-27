CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, uid TEXT NOT NULL, expiry INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, uid TEXT NOT NULL, quantity INTEGER NOT NULL, total INTEGER NOT NULL, shipping INTEGER NOT NULL, address TEXT NOT NULL, created TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'novo', payment TEXT, provider TEXT NOT NULL, method TEXT);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS attempts (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, expiry INTEGER NOT NULL);