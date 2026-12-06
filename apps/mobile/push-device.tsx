import { randomUUID } from 'expo-crypto';
import { isDevice } from 'expo-device';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useEffect,useRef,useState } from 'react';
import { AppState,Platform,View } from 'react-native';
import { Text } from './native-typography';
import { Failure } from './api';
import type { Client } from './api';
import { OwnerButton } from './owner-catalog';
import { validProjectId } from './push-notice';

type Language='lo'|'th'|'en';
type Theme={panel:string;ink:string;brand:string};
type Saved={id:string;enabled:boolean};
const projectId=validProjectId(process.env.EXPO_PUBLIC_KANGHAN_EAS_PROJECT_ID);
export const pushAvailable=Boolean(projectId&&isDevice&&(Platform.OS==='android'||Platform.OS==='ios'));
const labels={
  lo:{enable:'ເປີດແຈ້ງເຕືອນໃນມືຖື',disable:'ປິດແຈ້ງເຕືອນໃນມືຖື',registered:'ລົງທະບຽນເຄື່ອງນີ້ແລ້ວ',
    unavailable:'ແຈ້ງເຕືອນນອກແອັບຍັງບໍ່ພ້ອມໃນລຸ້ນນີ້.',failed:'ຍັງບໍ່ຢືນຢັນ. ກວດເນັດແລ້ວລອງໃໝ່.',permission:'ເປີດສິດແຈ້ງເຕືອນກ່ອນໃນຕັ້ງຄ່າມືຖື.'},
  th:{enable:'เปิดการแจ้งเตือนบนมือถือ',disable:'ปิดการแจ้งเตือนบนมือถือ',registered:'ลงทะเบียนเครื่องนี้แล้ว',
    unavailable:'รุ่นนี้ยังใช้การแจ้งเตือนนอกแอปไม่ได้',failed:'ยังไม่ยืนยัน ตรวจเน็ตแล้วลองอีกครั้ง',permission:'เปิดสิทธิ์แจ้งเตือนในการตั้งค่ามือถือก่อน'},
  en:{enable:'Enable phone notifications',disable:'Disable phone notifications',registered:'This phone is registered',
    unavailable:'Background notifications are not configured for this build.',failed:'Not confirmed. Check your connection and try again.',permission:'Allow notifications in your phone settings first.'},
};
const channelIds=['kitchen-ready','kitchen-orders','bill-requests','kitchen-routing'] as const;
const channelNames={
  lo:['ອາຫານພ້ອມ','ອໍເດີໃໝ່','ຂໍບິນ','ຍ້າຍຈຸດຜະລິດ'],
  th:['พร้อมเสิร์ฟ','ออเดอร์ใหม่','ขอบิล','ย้ายจุดผลิต'],
  en:['Food ready','New orders','Bill requests','Station changes'],
};
if(pushAvailable)Notifications.setNotificationHandler({handleNotification:async()=>({
  shouldShowBanner:true,shouldShowList:true,shouldPlaySound:true,shouldSetBadge:false,
})});
const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
let installation:Promise<string>|undefined;
async function installationId(){
  if(!installation)installation=(async()=>{
    const stored=await SecureStore.getItemAsync('kanghan.push.installation.v1');
    if(stored&&idPattern.test(stored))return stored;
    const id=randomUUID();
    await SecureStore.setItemAsync('kanghan.push.installation.v1',id);
    return id;
  })().catch(e=>{installation=undefined;throw e;});
  return installation;
}
const scopeKey=(api:Client,userId:string,loc:string)=>`kanghan.push.v1.${Array.from(`${api.realtimeAddress()}|${userId}|${loc}`,
  ch=>ch.charCodeAt(0).toString(16).padStart(4,'0')).join('')}`;

export function PushPreferences({api,userId,loc,locale,theme}:{api:Client;userId:string;loc:string;locale:Language;theme:Theme}){
  const t=labels[locale];
  const [saved,setSaved]=useState<Saved>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<'failed'|'permission'>();
  const generation=useRef(0);
  const lock=useRef(false);
  const record=useRef<Saved|undefined>(undefined);
  const language=useRef(locale);
  language.current=locale;
  const control=useRef<(enable:boolean)=>void>(()=>{});
  useEffect(()=>{
    if(!pushAvailable||!projectId)return;
    const project=projectId,slot=scopeKey(api,userId,loc),epoch=++generation.current;
    const current=()=>generation.current===epoch;
    async function put(value:Saved|undefined){
      if(value)await SecureStore.setItemAsync(slot,JSON.stringify(value));
      else await SecureStore.deleteItemAsync(slot);
      if(current()){record.current=value;setSaved(value);}
    }
    async function unregister(){
      const value=record.current;
      if(!value)return;
      await put({...value,enabled:false});
      try{await api.read(`/devices/${value.id}`,'DELETE',{loc,userId});}
      catch(e){if(!(e instanceof Failure)||e.code!=='NOT_FOUND')throw e;}
      if(current())await put(undefined);
    }
    async function register(ask:boolean,devicePushToken?:Notifications.DevicePushToken){
      if(!current()||lock.current)return;
      lock.current=true;setBusy(true);setError(undefined);
      try{
        if(Platform.OS==='android'){
          const names=channelNames[language.current];
          await Promise.all(channelIds.map((id,i)=>Notifications.setNotificationChannelAsync(id,{
            name:names[i],importance:Notifications.AndroidImportance.HIGH,sound:'default',enableVibrate:true,
            ...(i===0?{vibrationPattern:[0,180,100,180]}:{}),
          })));
        }
        let permission=await Notifications.getPermissionsAsync();
        if(!permission.granted&&ask&&current())permission=await Notifications.requestPermissionsAsync();
        if(!current())return;
        if(!permission.granted){
          await unregister();
          if(current())setError('permission');
          return;
        }
        const installation=await installationId();
        const token=await Notifications.getExpoPushTokenAsync({projectId:project,...(devicePushToken?{devicePushToken}:{})});
        if(!current())return;
        const reply=await api.read<{id:string}>('/devices','POST',{loc,userId,body:{
          installationId:installation,platform:Platform.OS,locale:language.current,token:token.data,
        }});
        if(!idPattern.test(reply.id))throw new Failure('INVALID_INPUT');
        if(current())await put({id:reply.id,enabled:true});
      }catch{if(current())setError('failed');}
      finally{lock.current=false;if(current())setBusy(false);}
    }
    async function disable(){
      if(!current()||lock.current)return;
      lock.current=true;setBusy(true);setError(undefined);
      try{await unregister();}
      catch{if(current())setError('failed');}
      finally{lock.current=false;if(current())setBusy(false);}
    }
    control.current=enable=>{if(enable)void register(true);else void disable();};
    let ready=false;
    void SecureStore.getItemAsync(slot).then(raw=>{
      if(!current())return;
      const value=raw?JSON.parse(raw) as Saved:undefined;
      if(value&&idPattern.test(value.id)&&typeof value.enabled==='boolean'){
        record.current=value;setSaved(value);
        if(value.enabled)void register(false);else void disable();
      }
    }).catch(()=>{if(current())setError('failed');}).finally(()=>{ready=true;});
    const foreground=AppState.addEventListener('change',state=>{
      if(!current()||!ready||state!=='active'||lock.current||!record.current)return;
      if(!record.current.enabled){void disable();return;}
      void Notifications.getPermissionsAsync().then(p=>{if(current()&&!p.granted)void disable();}).catch(()=>{});
    });
    const rotated=Notifications.addPushTokenListener(token=>{
      if(ready&&current()&&record.current?.enabled)void register(false,token);
    });
    return ()=>{generation.current++;control.current=()=>{};foreground.remove();rotated.remove();};
  },[api,loc,userId]);

  if(!pushAvailable)return <Text style={{color:theme.ink}}>{t.unavailable}</Text>;
  return <View style={{gap:8}}>
    {saved?.enabled&&!error&&<Text style={{color:theme.ink}}>{t.registered}</Text>}
    {error&&<Text accessibilityRole="alert" style={{color:theme.ink}}>{t[error]}</Text>}
    <OwnerButton title={saved?t.disable:t.enable} theme={theme} disabled={busy} press={()=>control.current(!saved)}/>
  </View>;
}
