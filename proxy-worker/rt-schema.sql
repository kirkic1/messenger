CREATE TABLE IF NOT EXISTS msgq (owner TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, qts INTEGER NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (owner, id));
CREATE INDEX IF NOT EXISTS idx_msgq_owner_qts ON msgq (owner, qts);
CREATE TABLE IF NOT EXISTS callq (owner TEXT NOT NULL, sig TEXT NOT NULL, body TEXT NOT NULL, qts INTEGER NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (owner, sig));
CREATE INDEX IF NOT EXISTS idx_callq_owner_qts ON callq (owner, qts);
CREATE TABLE IF NOT EXISTS sess (owner TEXT NOT NULL, id TEXT NOT NULL, name TEXT, platform TEXT, ua TEXT, created INTEGER, lastSeen INTEGER, PRIMARY KEY (owner, id));
CREATE INDEX IF NOT EXISTS idx_sess_owner_seen ON sess (owner, lastSeen);
