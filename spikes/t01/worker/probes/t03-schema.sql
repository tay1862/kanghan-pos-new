CREATE TABLE unit (site TEXT NOT NULL, id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','PREPARING','CANCELLED')), version INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(site,id)) STRICT;
-- statement
CREATE TABLE bill (site TEXT NOT NULL, id TEXT NOT NULL, total INTEGER NOT NULL CHECK(total > 0), received INTEGER NOT NULL DEFAULT 0 CHECK(received BETWEEN 0 AND total), version INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(site,id)) STRICT;
-- statement
CREATE TABLE command (
  site TEXT NOT NULL,
  actor TEXT NOT NULL,
  key TEXT NOT NULL,
  hash TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('START','VOID','PAY')),
  target TEXT NOT NULL,
  expected INTEGER NOT NULL CHECK(expected >= 0),
  amount INTEGER NOT NULL CHECK(amount >= 0),
  result_json TEXT NOT NULL DEFAULT 'null' CHECK(json_valid(result_json)),
  PRIMARY KEY(site,actor,key)
) STRICT;
-- statement
CREATE TABLE payment (site TEXT NOT NULL, actor TEXT NOT NULL, key TEXT NOT NULL, bill TEXT NOT NULL, amount INTEGER NOT NULL CHECK(amount > 0), PRIMARY KEY(site,actor,key)) STRICT;
-- statement
CREATE TABLE audit (site TEXT NOT NULL, actor TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(site,actor,key)) STRICT;
-- statement
CREATE TABLE outbox (sequence INTEGER PRIMARY KEY AUTOINCREMENT, site TEXT NOT NULL, actor TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, UNIQUE(site,actor,key)) STRICT;
-- statement
CREATE TABLE batch_probe (id TEXT PRIMARY KEY) STRICT;
-- statement
CREATE TABLE command_guard (assertion INTEGER NOT NULL CHECK(assertion = 1)) STRICT;
-- statement
CREATE TABLE fault (allowed INTEGER CHECK(allowed = 1)) STRICT;
-- statement
CREATE TRIGGER commit_command AFTER INSERT ON command BEGIN
  SELECT CASE WHEN NEW.kind IN ('START','VOID') AND NOT EXISTS (
    SELECT 1 FROM unit WHERE site=NEW.site AND id=NEW.target AND version=NEW.expected AND state='PENDING'
  ) THEN RAISE(ABORT,'unit_conflict') END;
  SELECT CASE WHEN NEW.kind='PAY' AND (
    NEW.amount <= 0 OR NOT EXISTS (
      SELECT 1 FROM bill WHERE site=NEW.site AND id=NEW.target AND version=NEW.expected AND NEW.amount <= total-received
    )
  ) THEN RAISE(ABORT,'bill_conflict') END;
  UPDATE unit SET version=version+1, state=CASE NEW.kind WHEN 'START' THEN 'PREPARING' ELSE 'CANCELLED' END
    WHERE NEW.kind IN ('START','VOID') AND site=NEW.site AND id=NEW.target;
  UPDATE bill SET version=version+1,received=received+NEW.amount
    WHERE NEW.kind='PAY' AND site=NEW.site AND id=NEW.target;
  INSERT INTO payment (site,actor,key,bill,amount)
    SELECT NEW.site,NEW.actor,NEW.key,NEW.target,NEW.amount WHERE NEW.kind='PAY';
  UPDATE command SET result_json = CASE WHEN NEW.kind='PAY' THEN (
    SELECT json_object(
      'kind', NEW.kind, 'target', NEW.target, 'version', version,
      'appliedLak', NEW.amount, 'remainingLak', total-received
    ) FROM bill WHERE site=NEW.site AND id=NEW.target
  ) ELSE (
    SELECT json_object(
      'kind', NEW.kind, 'target', NEW.target, 'version', version, 'state', state
    ) FROM unit WHERE site=NEW.site AND id=NEW.target
  ) END WHERE site=NEW.site AND actor=NEW.actor AND key=NEW.key;
  INSERT INTO audit (site,actor,key,kind,target) VALUES (NEW.site,NEW.actor,NEW.key,NEW.kind,NEW.target);
  INSERT INTO outbox (site,actor,key,kind,target) VALUES (NEW.site,NEW.actor,NEW.key,NEW.kind,NEW.target);
END;
