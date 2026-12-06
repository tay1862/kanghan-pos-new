import { useEffect,useState } from 'react';
import { View } from 'react-native';
import { Text } from './native-typography';
import { BusyIndicator } from './busy-indicator';
import { Failure } from './api';
import type { Client } from './api';
import { OwnerButton } from './owner-catalog';

type Locale='lo'|'th'|'en';
type Theme={panel:string;ink:string;brand:string};
type Snapshot={locationId:string;observedAt:number;openTickets:number;pendingPortions:number;preparingPortions:number;
  queuedPush:number;receiptWait:number;oldestQueuedPush:number|null;stoppedPush24h:number;lastEventAt:string|null;pushCredentialsConfigured:boolean};
const words={
  lo:{title:'ສະຖານະການໃຊ້ງານ',open:'ບິນເປີດ',pending:'ລໍຖ້າຄົວ',preparing:'ກຳລັງເຮັດ',queued:'ແຈ້ງເຕືອນລໍສົ່ງ',receipt:'ລໍຜົນຈາກຜູ້ໃຫ້ບໍລິການ',stopped:'ຢຸດສົ່ງໃນ 24 ຊົ່ວໂມງ',
    off:'ຍັງບໍ່ເປີດສົ່ງແຈ້ງເຕືອນນອກແອັບ.',error:'ໂຫຼດສະຖານະບໍ່ໄດ້.',at:'ກວດເມື່ອ',refresh:'ກວດໃໝ່'},
  th:{title:'สถานะการใช้งาน',open:'บิลเปิด',pending:'รอครัว',preparing:'กำลังทำ',queued:'แจ้งเตือนรอส่ง',receipt:'รอผลจากผู้ให้บริการ',stopped:'หยุดส่งใน 24 ชั่วโมง',
    off:'ยังไม่เปิดส่งแจ้งเตือนนอกแอป',error:'โหลดสถานะไม่ได้',at:'ตรวจเมื่อ',refresh:'ตรวจใหม่'},
  en:{title:'Operational status',open:'Open tickets',pending:'Pending portions',preparing:'Preparing',queued:'Push queued',receipt:'Awaiting provider receipt',stopped:'Stopped in last 24 hours',
    off:'Push sending is not configured.',error:'Could not load status.',at:'Checked at',refresh:'Check again'},
};
export function OwnerOperations({api,loc,userId,locale,theme,onExpired}:{api:Client;loc:string;userId:string;locale:Locale;theme:Theme;onExpired:()=>void}){
  const t=words[locale];
  const [snapshot,setSnapshot]=useState<Snapshot>();
  const [pending,setPending]=useState(true);
  const [failed,setFailed]=useState(false);
  const [attempt,refresh]=useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the Owner can request a fresh reading
  useEffect(()=>{
    let current=true;
    setSnapshot(undefined);setFailed(false);setPending(true);
    void api.read<Snapshot>('/operations/status','GET',{loc,userId}).then(value=>{
      if(!current)return;
      if(value.locationId!==loc)throw new Failure('SCOPE_CHANGED');
      setSnapshot(value);
    }).catch(e=>{
      if(!current)return;
      setFailed(true);
      if(e instanceof Failure&&e.code==='UNAUTHENTICATED')onExpired();
    }).finally(()=>{if(current)setPending(false);});
    return ()=>{current=false;};
  },[api,loc,userId,attempt,onExpired]);
  return <View style={{gap:8,paddingVertical:8}}>
    <Text accessibilityRole="header" style={{color:theme.ink,fontWeight:'600'}}>{t.title}</Text>
    <OwnerButton title={t.refresh} theme={theme} disabled={pending} press={()=>refresh(n=>n+1)}/>
    {pending&&<BusyIndicator color={theme.brand}/>}
    {failed&&<Text accessibilityRole="alert" style={{color:theme.ink}}>{t.error}</Text>}
    {snapshot&&<>
      <Text style={{color:theme.ink}}>{t.open}: {snapshot.openTickets} · {t.pending}: {snapshot.pendingPortions} · {t.preparing}: {snapshot.preparingPortions}</Text>
      <Text style={{color:theme.ink}}>{snapshot.pushCredentialsConfigured?
        `${t.queued}: ${snapshot.queuedPush} · ${t.receipt}: ${snapshot.receiptWait} · ${t.stopped}: ${snapshot.stoppedPush24h}`:t.off}</Text>
      <Text style={{color:theme.ink}}>{t.at}: {new Date(snapshot.observedAt).toLocaleString(locale)}</Text>
    </>}
  </View>;
}
