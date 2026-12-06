import { command } from './command';
import type { Command,Scope } from './command';

export type QueueSql={
  execAsync(sql:string):Promise<void>;
  runAsync(sql:string,...args:(string|number)[]):Promise<{changes:number}>;
  getFirstAsync<T>(sql:string,...args:(string|number)[]):Promise<T|null>;
};
const migration=`CREATE TABLE IF NOT EXISTS local_commands_v1 (
  api_origin TEXT NOT NULL, user_id TEXT NOT NULL, location_id TEXT NOT NULL,
  command_key TEXT NOT NULL, path TEXT NOT NULL, body_json TEXT NOT NULL,
  PRIMARY KEY(api_origin,user_id,location_id)
)`;
type Row={command_key:string;path:string;body_json:string};
export async function openQueue(sql:QueueSql,apiOrigin:string){
  await sql.execAsync(migration);
  const args=(scope:Scope)=>[apiOrigin,scope.userId,scope.locationId];
  return {
    async read(scope:Scope):Promise<Command|null>{
      const row=await sql.getFirstAsync<Row>(`SELECT command_key,path,body_json FROM local_commands_v1
        WHERE api_origin=? AND user_id=? AND location_id=?`,...args(scope));
      if(!row) return null;
      const body=JSON.parse(row.body_json) as Record<string,unknown>;
      return command(row.path,scope,row.command_key,body);
    },
    async prepare(job:Command){
      // A primary-key constraint makes this a single-flight durable slot per account/location.
      const saved=await sql.runAsync(`INSERT INTO local_commands_v1
        (api_origin,user_id,location_id,command_key,path,body_json) VALUES (?,?,?,?,?,?)
        ON CONFLICT(api_origin,user_id,location_id) DO NOTHING`,...args(job.scope),
        job.key,job.route,JSON.stringify(job.body));
      return saved.changes===1;
    },
    async confirm(job:Command){
      return (await sql.runAsync(`DELETE FROM local_commands_v1
        WHERE api_origin=? AND user_id=? AND location_id=? AND command_key=?`,...args(job.scope),job.key)).changes===1;
    },
  };
}
