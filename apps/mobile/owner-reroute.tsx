import { useEffect,useRef,useState } from 'react';
import { StyleSheet,View } from 'react-native';
import { Text,TextInput } from './native-typography';
import { BusyIndicator } from './busy-indicator';
import { Failure } from './api';
import type { Client,Unit } from './api';
import type { Outcome } from './command';
import { OwnerButton as Button } from './owner-catalog';

type Locale='lo'|'th'|'en';
type Theme={panel:string;ink:string;brand:string};
type Options={id:string;stationId:string;version:number;stations:{id:string;name:string}[]};
const words={
  lo:{action:'ຍ້າຍໄປຈຸດອື່ນ',notice:'ຍ້າຍຈຸດຜະລິດແລ້ວ',confirm:'ຢືນຢັນຍ້າຍຈານນີ້',reason:'ເຫດຜົນທີ່ຍ້າຍ',none:'ບໍ່ມີຈຸດອື່ນທີ່ຮັບຈານນີ້ໄດ້.',
    changed:'ຄິວຫຼືຈຸດສຳຮອງປ່ຽນແລ້ວ. ໂຫຼດໃໝ່ກ່ອນ.',error:'ໂຫຼດ ຫຼືຍ້າຍບໍ່ໄດ້.'},
  th:{action:'ย้ายไปจุดอื่น',notice:'ย้ายจุดผลิตแล้ว',confirm:'ยืนยันย้ายจานนี้',reason:'เหตุผลที่ย้าย',none:'ไม่มีจุดอื่นที่รับจานนี้ได้',
    changed:'คิวหรือจุดสำรองเปลี่ยนไป โหลดใหม่ก่อน',error:'โหลดหรือย้ายไม่ได้'},
  en:{action:'Move to another station',notice:'Production station changed',confirm:'Confirm moving this portion',reason:'Reason for moving',
    none:'No other station can take this portion.',changed:'The queue or eligible stations changed. Refresh first.',error:'Could not load or move this portion.'},
};
export const rerouteAction=(locale:Locale)=>words[locale].action;
export const rerouteNotice=(locale:Locale)=>words[locale].notice;
export function OwnerReroute({api,unit,station,loc,userId,locale,theme,enabled,submit,onExpired}:{
  api:Client;unit:Unit;station:string;loc:string;userId:string;locale:Locale;theme:Theme;enabled:boolean;onExpired:()=>void;
  submit:(route:string,body:Record<string,unknown>)=>Promise<Outcome<unknown>|undefined>;
}){
  const t=words[locale],route=`/production/units/${unit.id}/reroute`;
  const [options,setOptions]=useState<Options>();
  const [target,pick]=useState('');
  const [reason,explain]=useState('');
  const [error,setError]=useState<string>();
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{
    let current=true;
    void api.read<Options>(`${route}-options`,'GET',{loc,userId}).then(data=>{
      if(!current)return;
      if(data.id!==unit.id||data.stationId!==station||data.version!==unit.version){setError('STATE_CONFLICT');return;}
      setOptions(data);
    }).catch(e=>{
      if(!current)return;
      setError('UNAVAILABLE');
      if(e instanceof Failure&&e.code==='UNAUTHENTICATED')onExpired();
    });
    return ()=>{current=false;};
  },[api,route,station,loc,userId,unit.id,unit.version,onExpired]);
  async function confirm(){
    if(lock.current||!enabled||!options?.stations.some(x=>x.id===target)||!reason.trim()||error)return;
    lock.current=true;setBusy(true);
    try{
      const result=await submit(route,{targetStation:target,reason:reason.trim(),expectedVersion:options.version});
      if(result?.state==='blocked')setError(result.code);
      else if(result?.state!=='committed')setError('UNAVAILABLE');
    }finally{lock.current=false;setBusy(false);}
  }
  const ready=enabled&&!busy&&!error;
  return <View style={styles.box}>
    {!options&&!error&&<BusyIndicator color={theme.brand}/>}
    {error&&<Text accessibilityRole="alert" style={{color:theme.ink}}>{['STATE_CONFLICT','ROUTE_UNAVAILABLE','REFRESH_REQUIRED'].includes(error)?t.changed:t.error}</Text>}
    {options&&!options.stations.length&&<Text style={{color:theme.ink}}>{t.none}</Text>}
    {options&&options.stations.length>0&&<>
      <View style={styles.row}>{options.stations.map(x=><Button key={x.id} title={x.name} theme={theme} selected={target===x.id} disabled={!ready}
        press={()=>pick(x.id)}/>)}</View>
      <TextInput accessibilityLabel={t.reason} placeholder={t.reason} placeholderTextColor={theme.ink} value={reason} editable={ready}
        maxLength={250} onChangeText={explain} style={[styles.input,{color:theme.ink,borderColor:theme.ink}]}/>
      <Button theme={theme} title={t.confirm} disabled={!ready||!target||!reason.trim()} press={()=>void confirm()}/>
    </>}
  </View>;
}
const styles=StyleSheet.create({box:{width:'100%',gap:8,paddingVertical:8},row:{flexDirection:'row',flexWrap:'wrap',gap:8},
  input:{minHeight:48,borderWidth:1,borderRadius:8,padding:10}});
