export const legacySlotSchema=`CREATE TABLE IF NOT EXISTS local_commands_v1 (
  api_origin TEXT NOT NULL, user_id TEXT NOT NULL, location_id TEXT NOT NULL,
  command_key TEXT NOT NULL, path TEXT NOT NULL, body_json TEXT NOT NULL,
  PRIMARY KEY(api_origin,user_id,location_id)
)`;
