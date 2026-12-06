import { openDatabaseAsync } from 'expo-sqlite';
import { openQueue } from './queue';

export function nativeQueue(origin:string){
  let opening:ReturnType<typeof openQueue>|undefined;
  return ()=>{
    if(!opening) opening=openDatabaseAsync('kanghan-operations-v1.db')
      .then(sql=>openQueue(sql,origin))
      .catch(e=>{opening=undefined;throw e;});
    return opening;
  };
}
