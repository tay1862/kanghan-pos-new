import type { Catalog } from './api';
import type { Command, Scope } from './command';
import type { QueueSql } from './queue';

export type DraftLine={product:Catalog['products'][number];quantity:number;note:string};
export const draftSchema=`
CREATE TABLE IF NOT EXISTS local_drafts_v1 (
  api_origin TEXT NOT NULL, user_id TEXT NOT NULL, location_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL, lines_json TEXT NOT NULL,
  PRIMARY KEY(api_origin,user_id,location_id,ticket_id)
);
CREATE TABLE IF NOT EXISTS local_draft_revision_v1 (
  api_origin TEXT NOT NULL, user_id TEXT NOT NULL, location_id TEXT NOT NULL,
  ticket_id TEXT NOT NULL, revision TEXT NOT NULL,
  PRIMARY KEY(api_origin,user_id,location_id,ticket_id)
);
CREATE TRIGGER IF NOT EXISTS local_draft_revision_insert_v1 AFTER INSERT ON local_drafts_v1
BEGIN
  INSERT INTO local_draft_revision_v1
    VALUES(NEW.api_origin,NEW.user_id,NEW.location_id,NEW.ticket_id,lower(hex(randomblob(16))))
    ON CONFLICT(api_origin,user_id,location_id,ticket_id) DO UPDATE SET revision=excluded.revision;
END;
CREATE TRIGGER IF NOT EXISTS local_draft_revision_update_v1 AFTER UPDATE OF lines_json ON local_drafts_v1
BEGIN
  INSERT INTO local_draft_revision_v1
    VALUES(NEW.api_origin,NEW.user_id,NEW.location_id,NEW.ticket_id,lower(hex(randomblob(16))))
    ON CONFLICT(api_origin,user_id,location_id,ticket_id) DO UPDATE SET revision=excluded.revision;
END;
CREATE TRIGGER IF NOT EXISTS local_draft_revision_delete_v1 AFTER DELETE ON local_drafts_v1
BEGIN
  DELETE FROM local_draft_revision_v1 WHERE api_origin=OLD.api_origin
    AND user_id=OLD.user_id AND location_id=OLD.location_id AND ticket_id=OLD.ticket_id;
END;
INSERT OR IGNORE INTO local_draft_revision_v1
  SELECT api_origin,user_id,location_id,ticket_id,lower(hex(randomblob(16))) FROM local_drafts_v1;
`;
export const localSchema=`${draftSchema}
CREATE TABLE IF NOT EXISTS local_read_cache_v1 (
  api_origin TEXT NOT NULL, user_id TEXT NOT NULL, location_id TEXT NOT NULL,
  cache_key TEXT NOT NULL, value_json TEXT NOT NULL, saved_at INTEGER NOT NULL,
  PRIMARY KEY(api_origin,user_id,location_id,cache_key)
);
CREATE VIEW IF NOT EXISTS local_order_ack_v1 AS
  SELECT api_origin,user_id,location_id,command_key,path FROM local_commands_v1;
CREATE TRIGGER IF NOT EXISTS local_order_ack_delete_v1 INSTEAD OF DELETE ON local_order_ack_v1
BEGIN
  DELETE FROM local_drafts_v1 WHERE api_origin=OLD.api_origin AND user_id=OLD.user_id
    AND location_id=OLD.location_id AND OLD.path LIKE '/tickets/%/orders'
    AND ticket_id=substr(OLD.path,10,length(OLD.path)-16);
  DELETE FROM local_commands_v1 WHERE api_origin=OLD.api_origin AND user_id=OLD.user_id
    AND location_id=OLD.location_id AND command_key=OLD.command_key;
END;`;

export function localStorage(sql:QueueSql,args:(scope:Scope)=>string[]){
  let draftWrites=Promise.resolve();
  const incomplete=new Map<string,string>();
  return {
    flushDraftWrites:()=>draftWrites,
    unwrittenDrafts:(userId:string)=>[...incomplete.values()].filter(user=>user===userId).length,
    async forgetUnwritten(userId:string){
      await draftWrites;
      for(const [key,user] of incomplete)if(user===userId)incomplete.delete(key);
    },
    async readDraftSnapshot(scope:Scope,ticket:string){
      await draftWrites;
      const row=await sql.getFirstAsync<{lines_json:string;revision:string}>(`SELECT d.lines_json,r.revision
        FROM local_drafts_v1 d JOIN local_draft_revision_v1 r USING(api_origin,user_id,location_id,ticket_id)
        WHERE d.api_origin=? AND d.user_id=? AND d.location_id=? AND d.ticket_id=?`,...args(scope),ticket);
      return row?{revision:row.revision,lines:JSON.parse(row.lines_json) as DraftLine[]}:undefined;
    },
    async readDraft(scope:Scope,ticket:string):Promise<DraftLine[]>{
      await draftWrites;
      const row=await sql.getFirstAsync<{lines_json:string}>(`SELECT lines_json FROM local_drafts_v1
        WHERE api_origin=? AND user_id=? AND location_id=? AND ticket_id=?`,...args(scope),ticket);
      return row?JSON.parse(row.lines_json):[];
    },
    writeDraft(scope:Scope,ticket:string,lines:DraftLine[]){
      const id=JSON.stringify([...args(scope),ticket]);
      const write=draftWrites.then(async()=>{
      if(!lines.length){
        await sql.runAsync(`DELETE FROM local_drafts_v1 WHERE api_origin=? AND user_id=? AND location_id=? AND ticket_id=?`,...args(scope),ticket);
        return;
      }
      if(lines.length>12||lines.some(x=>!Number.isInteger(x.quantity)||x.quantity<1||x.note.length>250)
        ||lines.reduce((total,x)=>total+x.quantity,0)>30)throw new Error('Invalid draft');
      const json=JSON.stringify(lines.map(({product:{id,name,priceLak,available},quantity,note})=>({product:{id,name,priceLak,available},quantity,note})));
      await sql.runAsync(`INSERT INTO local_drafts_v1 VALUES(?,?,?,?,?)
        ON CONFLICT(api_origin,user_id,location_id,ticket_id) DO UPDATE SET lines_json=excluded.lines_json`,...args(scope),ticket,json);
      });
      draftWrites=write.then(()=>{incomplete.delete(id);},()=>{incomplete.set(id,scope.userId);});
      return write;
    },
    async readCache<T>(scope:Scope,key:string){
      const row=await sql.getFirstAsync<{value_json:string;saved_at:number}>(`SELECT value_json,saved_at FROM local_read_cache_v1
        WHERE api_origin=? AND user_id=? AND location_id=? AND cache_key=?`,...args(scope),key);
      if(!row || Date.now()-row.saved_at>86_400_000)return undefined;
      return {value:JSON.parse(row.value_json) as T,savedAt:row.saved_at};
    },
    async writeCache(scope:Scope,key:string,value:unknown){
      const json=JSON.stringify(value);
      if(!json||json.length>262_144)return;
      await sql.runAsync(`INSERT INTO local_read_cache_v1 VALUES(?,?,?,?,?,?)
        ON CONFLICT(api_origin,user_id,location_id,cache_key) DO UPDATE
        SET value_json=excluded.value_json,saved_at=excluded.saved_at`,...args(scope),key,json,Date.now());
      await sql.runAsync(`DELETE FROM local_read_cache_v1 WHERE api_origin=? AND user_id=? AND location_id=? AND cache_key NOT IN
        (SELECT cache_key FROM local_read_cache_v1 WHERE api_origin=? AND user_id=? AND location_id=?
          ORDER BY saved_at DESC,cache_key LIMIT 40)`,...args(scope),...args(scope));
    },
    async confirmCommitted(job:Command){
      // Scope + key + route ensure a late ACK cannot remove a different command/draft.
      await sql.runAsync(`DELETE FROM local_order_ack_v1 WHERE api_origin=? AND user_id=? AND location_id=?
        AND command_key=? AND path=?`,...args(job.scope),job.key,job.route);
    },
  };
}
