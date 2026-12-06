CREATE TABLE user (id TEXT PRIMARY KEY NOT NULL,email TEXT NOT NULL UNIQUE,name TEXT NOT NULL,email_verified INTEGER NOT NULL,image TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,username TEXT UNIQUE,display_username TEXT);
CREATE TABLE session (id TEXT PRIMARY KEY NOT NULL,token TEXT NOT NULL UNIQUE,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,ip_address TEXT,user_agent TEXT,user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE);
CREATE TABLE account (id TEXT PRIMARY KEY NOT NULL,account_id TEXT NOT NULL,provider_id TEXT NOT NULL,user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,access_token TEXT,refresh_token TEXT,id_token TEXT,access_token_expires_at INTEGER,refresh_token_expires_at INTEGER,scope TEXT,password TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE TABLE verification (id TEXT PRIMARY KEY NOT NULL,identifier TEXT NOT NULL,value TEXT NOT NULL,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE INDEX session_user ON session(user_id);
CREATE UNIQUE INDEX account_provider_user ON account(provider_id,account_id);
CREATE INDEX account_user ON account(user_id);
CREATE INDEX verification_identifier ON verification(identifier);
CREATE TABLE rate_limit (id TEXT PRIMARY KEY NOT NULL,key TEXT NOT NULL UNIQUE,count INTEGER NOT NULL,last_request INTEGER NOT NULL);
