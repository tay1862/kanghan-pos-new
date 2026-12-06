import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useCallback,useEffect,useRef,useState } from 'react';
import { AppState,Pressable,ScrollView,StyleSheet,View } from 'react-native';
import { Text,TextInput } from './native-typography';
import { BusyIndicator } from './busy-indicator';
import { emptyFeedback } from './feedback';
import { FontNotices } from './font-notices';
import { apiOrigin,createClient,Failure } from './api';
import type { Catalog,Client,Detail,Identity,Role,Ticket,TicketSummary,Unit } from './api';
import { nativeQueue } from './native-queue';
import { useCommand } from './use-command';
import type { LocalWork } from './account-local';
import { OwnerCatalog,ownerCatalogTitle } from './owner-catalog';
import { OwnerStaff,ownerStaffTitle } from './owner-staff';
import { OwnerSettings,ownerSettingsTitle } from './owner-settings';
import { OwnerReroute,rerouteAction,rerouteNotice } from './owner-reroute';
import { useLocationUpdates } from './sync';
import { PushPreferences,pushAvailable } from './push-device';
import { pushNoticeId,resolvePushNotice } from './push-notice';
import { modeFor,modePanes,modesFor,openingPane } from './workspace-mode';
import { groupKds,unitElapsed } from './kds-view';
import { livePalette } from './palette';
import type { LivePalette } from './palette';
import { ticketDetails } from './ticket-details';
import { useOrderOutbox } from './use-order-outbox';
import { canReviewOrder } from './outbox';
import type { PendingOrder,PendingUnit } from './outbox';
import type { DraftLine } from './local';
import type { Outcome,Scope } from './command';

import type { Language,ThemeMode } from './device-preferences';
export type { Language } from './device-preferences';
const labels={
  lo:{username:'ຊື່ຜູ້ໃຊ້',password:'ລະຫັດຜ່ານ',signin:'ເຂົ້າລະບົບ',signout:'ອອກລະບົບ',retry:'ລອງອີກຄັ້ງ',
    bad:'ຊື່ຜູ້ໃຊ້ ຫຼືລະຫັດບໍ່ຖືກ',network:'ຕໍ່ເຊື່ອມບໍ່ໄດ້',denied:'ບັນຊີບໍ່ມີສິດ',unavailable:'ໃຊ້ງານບໍ່ໄດ້ຕອນນີ້',wait:'ລອງໃໝ່ໃນອີກບຶດໜຶ່ງ',expired:'ກະລຸນາເຂົ້າລະບົບໃໝ່',
    location:'ສາຂາ',tickets:'ບິນເປີດ',catalog:'ເມນູ',production:'ຄິວອາຫານ',back:'ກັບຄືນ',status:'ສະຖານະ',refresh:'ໂຫຼດໃໝ່',
    OWNER:'ເຈົ້າຂອງ',STAFF:'ພະນັກງານ',PRODUCTION:'ຈຸດຜະລິດ',more:'ສະແດງຕື່ມ',offlineLogout:'ອອກຈາກເຄື່ອງນີ້ແລ້ວ; ຍັງບໍ່ໄດ້ຢືນຢັນການປິດ session ຢູ່ server.'},
  th:{username:'ชื่อผู้ใช้',password:'รหัสผ่าน',signin:'เข้าสู่ระบบ',signout:'ออกจากระบบ',retry:'ลองอีกครั้ง',
    bad:'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',network:'เชื่อมต่อไม่ได้',denied:'บัญชีไม่มีสิทธิ์',unavailable:'ยังใช้งานไม่ได้',wait:'รอสักครู่แล้วลองอีกครั้ง',expired:'กรุณาเข้าสู่ระบบใหม่',
    location:'สาขา',tickets:'บิลเปิด',catalog:'เมนู',production:'คิวอาหาร',back:'ย้อนกลับ',status:'สถานะ',refresh:'โหลดใหม่',
    OWNER:'เจ้าของ',STAFF:'พนักงาน',PRODUCTION:'จุดผลิต',more:'แสดงเพิ่ม',offlineLogout:'ออกจากเครื่องนี้แล้ว แต่ยังไม่ได้ยืนยันการปิดเซสชันที่เซิร์ฟเวอร์'},
  en:{username:'Username',password:'Password',signin:'Sign in',signout:'Sign out',retry:'Try again',
    bad:'Incorrect username or password',network:'Unable to connect',denied:'This account does not have access',unavailable:'Temporarily unavailable',wait:'Wait a moment and try again',expired:'Please sign in again',
    location:'Location',tickets:'Open tickets',catalog:'Catalog',production:'Production queue',back:'Back',status:'Status',refresh:'Refresh',
    OWNER:'Owner',STAFF:'Staff',PRODUCTION:'Production',more:'Show more',offlineLogout:'Signed out on this device. Server sign-out was not confirmed.'},
};
const operations={
  lo:{position:'ເລກໂຕະ ຫຼື ຊື່ບິນ',create:'ເປີດບິນ',duplicate:'ມີບິນເລກໂຕະນີ້ແລ້ວ',confirm:'ຢືນຢັນເປີດບິນແຍກ',start:'ເລີ່ມເຮັດ',ready:'ພ້ອມເສີບ',
    recovery:'ຍັງບໍ່ຮູ້ຜົນຄຳສັ່ງ. ກວດອີກຄັ້ງກ່ອນສົ່ງໃໝ່.',recover:'ກວດຜົນຄຳສັ່ງເດີມ',committed:'ບັນທຶກແລ້ວ',conflict:'ຂໍ້ມູນປ່ຽນແລ້ວ. ໂຫຼດໃໝ່ກ່ອນ.',closed:'ຍັງບໍ່ໄດ້ເປີດມື້ຂາຍ',request:'ຂໍບິນ',move:'ຍ້າຍໂຕະ',addOrder:'ເພີ່ມອໍເດີ',send:'ສົ່ງເຂົ້າຄົວ',note:'ໝາຍເຫດ',plus:'ເພີ່ມ',minus:'ຫຼຸດ',total:'ລວມກ່ອນສ່ວນຫຼຸດ ແລະ ອາກອນ',sold:'ໝົດ',review:'ກວດອໍເດີ',updated:'ລາຄາ ຫຼືເມນູປ່ຽນແລ້ວ. ໂຫຼດໃໝ່.'},
  th:{position:'เลขโต๊ะหรือชื่อบิล',create:'เปิดบิล',duplicate:'มีบิลสำหรับโต๊ะนี้แล้ว',confirm:'ยืนยันเปิดบิลแยก',start:'เริ่มทำ',ready:'พร้อมเสิร์ฟ',
    recovery:'ยังไม่ทราบผลคำสั่ง ตรวจสอบก่อนส่งใหม่',recover:'ตรวจผลคำสั่งเดิม',committed:'บันทึกแล้ว',conflict:'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดใหม่',closed:'ยังไม่เปิดวันขาย',request:'ขอบิล',move:'ย้ายโต๊ะ',addOrder:'เพิ่มออเดอร์',send:'ส่งเข้าครัว',note:'หมายเหตุ',plus:'เพิ่ม',minus:'ลด',total:'รวมก่อนส่วนลดและภาษี',sold:'หมด',review:'ตรวจออเดอร์',updated:'ราคาหรือเมนูเปลี่ยนแล้ว กรุณาโหลดใหม่'},
  en:{position:'Table number or ticket name',create:'Open ticket',duplicate:'There is already an open ticket for this table',confirm:'Confirm separate ticket',start:'Start',ready:'Ready',
    recovery:'Outcome unknown. Check the existing command before sending another.',recover:'Check existing command',committed:'Saved',conflict:'Data changed. Refresh and review.',closed:'The business day is not open',request:'Request bill',move:'Move table',addOrder:'Add order',send:'Send to production',note:'Note',plus:'Add',minus:'Remove',total:'Subtotal before discount and tax',sold:'Sold out',review:'Review order',updated:'Price or availability changed. Refresh and review.'},
};
const extra={
  lo:{search:'ຄົ້ນຫາ',merge:'ລວມບິນ',mergeInto:'ເລືອກບິນປາຍທາງ',confirmMerge:'ຢືນຢັນລວມບິນ',void:'ຍົກເລີກສ່ວນນີ້',reason:'ເຫດຜົນ',confirmVoid:'ຢືນຢັນຍົກເລີກ',pick:'ເລືອກ',active:'ກຳລັງເຮັດ',history:'ຍົກເລີກແລ້ວ',sent:'ສົ່ງຄົວເວລາ',sync:'ມີຂໍ້ມູນໃໝ່. ກົດໂຫຼດໃໝ່ເມື່ອພ້ອມ.',availability:'ເມນູໝົດ',reopen:'ເປີດຂາຍ',close:'ໝາຍວ່າໝົດ'},
  th:{search:'ค้นหา',merge:'รวมบิล',mergeInto:'เลือกบิลปลายทาง',confirmMerge:'ยืนยันรวมบิล',void:'ยกเลิกจานนี้',reason:'เหตุผล',confirmVoid:'ยืนยันยกเลิก',pick:'เลือก',active:'กำลังทำ',history:'ยกเลิกแล้ว',sent:'ส่งครัวเมื่อ',sync:'มีข้อมูลใหม่ โหลดใหม่เมื่อพร้อม',availability:'เมนูหมด',reopen:'เปิดขาย',close:'ทำเครื่องหมายว่าหมด'},
  en:{search:'Search',merge:'Merge tickets',mergeInto:'Choose the destination ticket',confirmMerge:'Confirm merge',void:'Void this portion',reason:'Reason',confirmVoid:'Confirm void',pick:'Select',active:'In progress',history:'Cancelled',sent:'Sent to production at',sync:'New updates. Refresh when ready.',availability:'Menu availability',reopen:'Make available',close:'Mark sold out'},
};
const appOrigin=apiOrigin(process.env.EXPO_PUBLIC_KANGHAN_API_ORIGIN);
const client=appOrigin?createClient(appOrigin,SecureStore):null;
const openQueue=appOrigin?nativeQueue(appOrigin):undefined;
export const liveEnabled=client!==null;
type Texts=typeof labels.en;
const formats={lo:'lo-LA',th:'th-TH',en:'en-US'};
const amount=(value:number,locale:Language)=>`${new Intl.NumberFormat(formats[locale]).format(value)} ₭`;
const explain=(e:unknown,t:Texts)=>{
  if(!(e instanceof Failure)) return t.unavailable;
  return ({BAD_LOGIN:t.bad,NETWORK:t.network,FORBIDDEN:t.denied,UNAUTHENTICATED:t.expired,RATE_LIMIT:t.wait} as Record<string,string>)[e.code]??t.unavailable;
};
const statusLabels={
  lo:{OPEN:'ເປີດ',BILL_REQUESTED:'ຂໍບິນ',PENDING:'ລໍຖ້າ',PREPARING:'ກຳລັງເຮັດ',READY:'ພ້ອມເສີບ',CANCELLED:'ຍົກເລີກ',MERGED:'ລວມແລ້ວ'},
  th:{OPEN:'เปิด',BILL_REQUESTED:'ขอบิล',PENDING:'รอ',PREPARING:'กำลังทำ',READY:'พร้อมเสิร์ฟ',CANCELLED:'ยกเลิก',MERGED:'รวมแล้ว'},
  en:{OPEN:'Open',BILL_REQUESTED:'Bill requested',PENDING:'Waiting',PREPARING:'Preparing',READY:'Ready',CANCELLED:'Cancelled',MERGED:'Merged'},
};
const statusName=(s:string,locale:Language)=>(statusLabels[locale] as Record<string,string>)[s]??s;
type Pane='tickets'|'catalog'|'production'|'ownerCatalog';
type AvailabilityProduct={id:string;name:string;available:number};
type Page={kind:'availability';value:{catalogVersion:number;products:AvailabilityProduct[];nextCursor:string|null}}|{kind:'tickets';rows:TicketSummary[];next:number|null}|{kind:'catalog';rows:Catalog['products'];next:string|null}|
  {kind:'production';rows:Unit[];next:string|null;counts:{pending:number;preparing:number};asOf:number;receivedAt:number}|{kind:'detail';value:Detail};
type Local=ReturnType<typeof nativeQueue>;
type Submit=(route:string,body:Record<string,unknown>)=>Promise<Outcome<unknown>|undefined>;
type Enqueue=(ticket:string,body:Record<string,unknown>)=>Promise<boolean>;
type EnqueueUnit=(id:string,action:'start'|'ready',expectedVersion:number)=>Promise<boolean>;
const localLabels={
  lo:{stale:'ອອບລາຍ: ຂໍ້ມູນທີ່ເຄີຍໂຫຼດ',draft:'ອໍເດີຮ່າງ · ຍັງບໍ່ສົ່ງ',verify:'ໂຫຼດເມນູລ່າສຸດ ແລ້ວກວດລາຄາແລະລາຍການກ່ອນສົ່ງ',unsaved:'ຍັງບັນທຶກຮ່າງບໍ່ໄດ້',save:'ບັນທຶກຮ່າງຄືນ'},
  th:{stale:'ออฟไลน์: ข้อมูลจากการโหลดครั้งก่อน',draft:'ออเดอร์ร่าง · ยังไม่ส่ง',verify:'โหลดเมนูล่าสุดแล้วตรวจราคาและรายการก่อนส่ง',unsaved:'ยังบันทึกร่างไม่ได้',save:'บันทึกร่างอีกครั้ง'},
  en:{stale:'Offline: previously downloaded data',draft:'Draft order · not sent',verify:'Reload the menu and review current prices and items before sending',unsaved:'Draft could not be saved',save:'Retry saving draft'},
};
type CacheResult<T>={value:T;savedAt?:number};
async function cachedRead<T>(open:Local,scope:Scope,key:string,read:()=>Promise<T>):Promise<CacheResult<T>>{
  const stamp=open.cacheStamp(scope.userId);
  let value:T;
  try{value=await read();}
  catch(err){
    if(!(err instanceof Failure)||err.code!=='NETWORK')throw err;
    const cached=await open().then(db=>db.readCache<T>(scope,key,stamp)).catch(()=>undefined);
    if(!cached)throw err;
    return cached;
  }
  // A cache write failure must not turn a successful server read into an offline result.
  await open().then(db=>db.writeCache(scope,key,value,stamp)).catch(()=>{});
  return {value};
}
type Layout=LivePalette;
function Action({title,press,style,disabled=false,selected=false}:{title:string;press:()=>void;style:Layout;disabled?:boolean;selected?:boolean}){
  return <Pressable accessibilityRole="button" accessibilityState={{disabled,selected}} disabled={disabled} onPress={press}
    style={[s.button,{borderColor:style.brand,backgroundColor:selected?style.brand:style.panel,opacity:disabled?0.55:1}]}>
    <Text style={{color:selected?style.selectedInk:style.ink,fontWeight:'600'}}>{title}</Text>
  </Pressable>;
}

const themeLabels={
  lo:{system:'ຕາມມືຖື',light:'ສີສະຫວ່າງ',dark:'ສີມືດ'},
  th:{system:'ตามมือถือ',light:'โหมดสว่าง',dark:'โหมดมืด'},
  en:{system:'System theme',light:'Light theme',dark:'Dark theme'},
};
const profileLabels={
  lo:{show:'ສະແດງລະຫັດ',hide:'ເຊື່ອງລະຫັດ',checking:'ກຳລັງກວດການເຊື່ອມຕໍ່',online:'ເຊື່ອມຕໍ່ POS ແລ້ວ',
    offline:'ຕໍ່ POS ບໍ່ໄດ້. ກວດເນັດ.',unavailable:'ກວດການເຊື່ອມຕໍ່ POS ບໍ່ໄດ້',last:'ກວດລ່າສຸດ'},
  th:{show:'แสดงรหัสผ่าน',hide:'ซ่อนรหัสผ่าน',checking:'กำลังตรวจการเชื่อมต่อ',online:'เชื่อมต่อ POS แล้ว',
    offline:'เชื่อมต่อ POS ไม่ได้ ตรวจเน็ต',unavailable:'ตรวจการเชื่อมต่อ POS ไม่ได้',last:'ตรวจล่าสุด'},
  en:{show:'Show password',hide:'Hide password',checking:'Checking connection',online:'Connected to POS',
    offline:'Can’t reach POS. Check your connection.',unavailable:'Couldn’t check the POS connection',last:'Last checked'},
};
const leavingLabels={
  lo:{prompt:'ຍັງມີວຽກຄ້າງໃນມືຖືນີ້',draft:'ອໍເດີຮ່າງ',queued:'ຄຳສັ່ງຄ້າງ',receipt:'ລໍຖ້າກວດຜົນ',unsaved:'ມີຮ່າງທີ່ບັນທຶກບໍ່ສຳເລັດ. ກັບໄປກົດບັນທຶກໃໝ່ກ່ອນອອກ.',leaveUnsaved:'ອອກລະບົບໂດຍບໍ່ເກັບຮ່າງທີ່ຍັງບໍ່ບັນທຶກ',
    unknown:'ກວດຈຳນວນວຽກຄ້າງບໍ່ໄດ້.',retained:'ວຽກຄ້າງຈະຢູ່ໃນເຄື່ອງນີ້. ເຂົ້າບັນຊີເກົ່າຄືນເພື່ອສືບຕໍ່.',
    stay:'ຢູ່ໃນລະບົບຕໍ່',leave:'ອອກລະບົບແລະເກັບວຽກຄ້າງ',cleanup:'ລຶບຂໍ້ມູນທີ່ເຄີຍໂຫຼດອອກບໍ່ສຳເລັດ.',savedLogin:'ລຶບການເຂົ້າລະບົບທີ່ບັນທຶກໃນເຄື່ອງນີ້ບໍ່ສຳເລັດ.'},
  th:{prompt:'ยังมีงานค้างบนเครื่องนี้',draft:'ร่างออเดอร์',queued:'คำสั่งค้าง',receipt:'รอตรวจผล',unsaved:'มีร่างที่บันทึกไม่สำเร็จ กลับไปลองบันทึกอีกครั้งก่อนออก',leaveUnsaved:'ออกโดยไม่เก็บร่างที่ยังไม่ได้บันทึก',
    unknown:'ตรวจจำนวนงานค้างไม่ได้',retained:'งานค้างจะอยู่บนเครื่องนี้ ลงชื่อเข้าใช้บัญชีเดิมเพื่อทำต่อ',
    stay:'อยู่ในระบบต่อ',leave:'ออกจากระบบและเก็บงานค้าง',cleanup:'ล้างข้อมูลที่เคยโหลดไม่สำเร็จ',savedLogin:'ลบข้อมูลเข้าสู่ระบบที่บันทึกบนเครื่องนี้ไม่สำเร็จ'},
  en:{prompt:'There is unfinished work on this device',draft:'Order drafts',queued:'Pending commands',receipt:'Unconfirmed results',unsaved:'A draft could not be saved. Go back and retry saving it before signing out.',leaveUnsaved:'Sign out without unsaved changes',
    unknown:'The device could not check for unfinished work.',retained:'Unfinished work stays on this device. Sign back into the same account to continue.',
    stay:'Stay signed in',leave:'Sign out and keep work',cleanup:'Previously downloaded data could not be cleared.',savedLogin:'Saved sign-in could not be cleared from this device.'},
};
export function SessionScreen({locale,setLocale,dark,theme,setTheme}:{
  locale:Language;setLocale:(x:Language)=>void;dark:boolean;theme:ThemeMode;setTheme:(x:ThemeMode)=>void;
}){
  const style=livePalette[dark?'dark':'light'];
  const t=labels[locale];
  const [me,setMe]=useState<Identity|null>(null);
  const active=useRef<Identity|null>(null);
  const [restoring,restoreState]=useState<'loading'|'done'|'failed'>('loading');
  const [attempt,tryAgain]=useState(0);
  const [username,setUsername]=useState('');
  const [password,setPassword]=useState('');
  const [showPassword,setShowPassword]=useState(false);
  const [error,setError]=useState<unknown>();
  const [notice,setNotice]=useState(false);
  const [busy,setBusy]=useState(false);
  const [review,setReview]=useState<{work?:LocalWork}>();
  const [cleanup,setCleanup]=useState(false);
  const [credentialCleanup,setCredentialCleanup]=useState(false);
  const ending=useRef(false);
  const reviewing=useRef(false);
  const leaving=leavingLabels[locale];
  const enter=useCallback((identity:Identity|null)=>{
    active.current=identity;
    if(identity)openQueue?.activateAccount(identity.userId);
    setMe(identity);setReview(undefined);setCleanup(false);setCredentialCleanup(false);
  },[]);
  const exit=useCallback(async(expired=false)=>{
    const actor=active.current;
    if(!client||!actor||ending.current)return;
    ending.current=true;
    active.current=null;
    setBusy(true);setMe(null);setReview(undefined);setError(undefined);setCleanup(false);setCredentialCleanup(false);
    try{
      // Fence client responses synchronously, then retire account cache before a new sign-in.
      const apiLogout=client.logout();
      const storageClear=openQueue?.retireAccount(actor.userId);
      const [server,cache]=await Promise.allSettled([apiLogout,storageClear]);
      setNotice(!expired&&server.status==='fulfilled'&&!server.value);
      setCredentialCleanup(server.status==='rejected');
      setCleanup(cache.status==='rejected');
      if(expired)setError(new Failure('UNAUTHENTICATED'));

    }finally{ending.current=false;setBusy(false);}
  },[]);
  const onExpired=useCallback(()=>{void exit(true);},[exit]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the attempt counter explicitly retries restoring the stored session
  useEffect(()=>{
    if(!client) return;
    let current=true;
    client.restore().then(async result=>{
      if(!current)return;
      if(result && !result.roles.length){await client?.logout();throw new Failure('FORBIDDEN');}
      if(current){enter(result);restoreState('done');}
    }).catch(e=>{
      if(!current)return;
      restoreState(e instanceof Failure && ['UNAUTHENTICATED','FORBIDDEN'].includes(e.code)?'done':'failed');
      setError(e);
    });
    return ()=>{current=false;};
  },[attempt,enter]);
  useEffect(()=>{
    const sub=AppState.addEventListener('change',state=>{if(state!=='active')setShowPassword(false);});
    return ()=>sub.remove();
  },[]);
  async function signIn(){
    if(!client || !username.trim() || !password || busy) return;
    setBusy(true);setError(undefined);setNotice(false);
    const value=password;
    setPassword('');setShowPassword(false);
    try{enter(await client.login(username,value));setUsername('');}
    catch(e){setError(e);}
    finally{setBusy(false);}
  }
  async function reviewSignOut(){
    const actor=active.current;
    if(!actor||busy||ending.current||reviewing.current)return;
    reviewing.current=true;setBusy(true);
    try{
      const pending=await openQueue?.().then(db=>db.pendingAccount(actor.userId));
      if(active.current!==actor)return;
      if(pending&&pending.drafts+pending.queued+pending.receipts+pending.unsaved===0){await exit();return;}
      setReview({work:pending});
    }catch{
      if(active.current===actor)setReview({});
    }finally{
      reviewing.current=false;
      if(!ending.current)setBusy(false);
    }
  }
  return (
    <ScrollView automaticallyAdjustKeyboardInsets contentInsetAdjustmentBehavior="never" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={{backgroundColor:style.page}} contentContainerStyle={s.outer}>
      <Text accessibilityRole="header" style={[s.heading,{color:style.ink}]}>Kanghan POS</Text>
      <View style={s.row}>
        {([['lo','ລາວ'],['th','ไทย'],['en','English']] as const).map(([code,title])=>
          <Action key={code} title={title} press={()=>setLocale(code)} style={style} selected={locale===code}/>)}
      </View>
      <View style={s.row}>{(['system','light','dark'] as const).map(value=>
        <Action key={value} title={themeLabels[locale][value]} style={style} selected={theme===value} press={()=>setTheme(value)}/>)}</View>
      {restoring==='loading' && <BusyIndicator accessibilityLabel={t.wait} color={style.brand}/>}
      {restoring==='failed' && <Action title={t.retry} press={()=>{setError(undefined);restoreState('loading');tryAgain(attempt+1);}} style={style}/>}
      {restoring==='done' && !me &&
        <View style={[s.panel,{backgroundColor:style.panel}]}>
          <TextInput accessibilityLabel={t.username} autoCapitalize="none" autoCorrect={false} autoComplete="username" value={username}
            onChangeText={setUsername} placeholder={t.username} placeholderTextColor={style.muted} style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
          <TextInput accessibilityLabel={t.password} secureTextEntry={!showPassword} autoCapitalize="none" autoComplete="current-password" value={password}
            onChangeText={setPassword} placeholder={t.password} placeholderTextColor={style.muted} maxLength={128}
            style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
          <Action title={showPassword?profileLabels[locale].hide:profileLabels[locale].show}
            style={style} disabled={busy} press={()=>setShowPassword(v=>!v)}/>
          <Action title={t.signin} press={()=>void signIn()} disabled={busy||!username.trim()||!password} style={style}/>
        </View>
      }
      {me && client &&
        <View style={s.section}>
          {!!me.displayName&&<Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>{me.displayName}</Text>}
          {!review&&<Action title={t.signout} press={()=>void reviewSignOut()} disabled={busy} style={style}/>}
          {review&&<View style={[s.panel,{backgroundColor:style.panel}]}>
            <Text accessibilityRole="header" style={{color:style.ink}}>{leaving.prompt}</Text>
            <Text style={{color:style.ink}}>{review.work?`${leaving.draft}: ${review.work.drafts} · ${leaving.queued}: ${review.work.queued} · ${leaving.receipt}: ${review.work.receipts}`:leaving.unknown}</Text>
            {Boolean(review.work?.unsaved)&&<Text accessibilityRole="alert" style={{color:style.ink}}>{leaving.unsaved}</Text>}
            <Text style={{color:style.ink}}>{leaving.retained}</Text>
            <Action title={leaving.stay} press={()=>setReview(undefined)} disabled={busy} style={style}/>
            <Action title={review.work?.unsaved?leaving.leaveUnsaved:leaving.leave} press={()=>void exit()} disabled={busy} style={style}/>
          </View>}
          <View pointerEvents={busy||review?'none':'auto'} importantForAccessibility={busy||review?'no-hide-descendants':'auto'}
            accessibilityElementsHidden={Boolean(busy||review)} style={busy||review?{display:'none'}:s.section}>
            <Workspace key={me.userId} api={client} me={me} locale={locale} style={style} onExpired={onExpired}/>
          </View>
        </View>
      }
      {credentialCleanup&&<Text accessibilityRole="alert" style={{color:style.ink}}>{leaving.savedLogin}</Text>}
      {cleanup&&<Text accessibilityRole="alert" style={{color:style.ink}}>{leaving.cleanup}</Text>}
      {(error!==undefined || notice) &&
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>
          {error!==undefined?explain(error,t):t.offlineLogout}
        </Text>
      }
      <FontNotices locale={locale} ink={style.ink}/>
    </ScrollView>
  );
}
function Workspace({api,me,locale,style,onExpired}:{api:Client;me:Identity;locale:Language;style:Layout;onExpired:()=>void}){
  const t=labels[locale];
  const locations=[...new Map(me.roles.map(r=>[r.locationId,r.locationName])).entries()];
  const [loc,setLoc]=useState(locations[0]?.[0]??'');
  const modes=modesFor(me,loc);
  const [selectedMode,setMode]=useState<Role>();
  const mode=modeFor(me,loc,selectedMode);
  const stations=me.stations.filter(x=>x.locationId===loc);
  const [pane,setPane]=useState<Pane>(()=>openingPane(modeFor(me,loc)));
  const [station,setStation]=useState(stations[0]?.stationId??'');
  const panes=modePanes(mode,stations.length>0);
  const visiblePane=panes.includes(pane)?pane:panes[0];
  const activeMode=useRef(mode);
  activeMode.current=mode;
  function changeMode(next:Role){
    if(!modes.includes(next))return;
    setMode(next);setPane(openingPane(next));
  }
  function openTicketPane(){
    const ordering=modes.find(r=>r==='OWNER'||r==='STAFF');
    if(!ordering)return;
    if(mode==='PRODUCTION')setMode(ordering);
    setPane('tickets');
  }
  const [pushOpen,setPushOpen]=useState<{id:string;loc:string;nonce:number}>();
  const activeLocation=useRef(loc);
  activeLocation.current=loc;
  const authorizedLocations=JSON.stringify(locations.map(([id])=>id));
  const handledNotices=useRef(new Set<string>());
  useEffect(()=>{
    if(!pushAvailable)return;
    let current=true;
    const where=JSON.parse(authorizedLocations) as string[];
    async function receive(response:Notifications.NotificationResponse){
      if(!current||response.actionIdentifier!==Notifications.DEFAULT_ACTION_IDENTIFIER)return;
      const data=response.notification.request.content.data,id=pushNoticeId(data);
      if(!id||handledNotices.current.has(id))return;
      handledNotices.current.add(id);
      if(handledNotices.current.size>30){
        const oldest=handledNotices.current.values().next().value;
        if(oldest)handledNotices.current.delete(oldest);
      }
      Notifications.clearLastNotificationResponse();
      const notice=await resolvePushNotice(api,data,activeLocation.current,where,me.userId,()=>current);
      if(!current||!notice)return;
      const next=modeFor(me,notice.loc,activeMode.current);
      setLoc(notice.loc);
      setStation(me.stations.find(x=>x.locationId===notice.loc)?.stationId??'');
      setMode(next);setPane(openingPane(next));
      setPushOpen(old=>({...notice,nonce:(old?.nonce??0)+1}));
    }
    const sub=Notifications.addNotificationResponseReceivedListener(response=>void receive(response));
    const last=Notifications.getLastNotificationResponse();
    if(last)void receive(last);
    return ()=>{current=false;sub.remove();};
  },[api,authorizedLocations,me]);
  return <View style={s.section}>
    <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>{t.location}</Text>
    <View style={s.row}>{locations.map(([id,name])=><Action key={id} title={name} style={style} selected={id===loc}
      press={()=>{const next=modeFor(me,id,mode);setLoc(id);setMode(next);
        setStation(me.stations.find(x=>x.locationId===id)?.stationId??'');setPane(openingPane(next));}}/>)}</View>
    <View style={s.row}>{modes.map(r=><Action key={r} title={t[r]} style={style} selected={r===mode} press={()=>changeMode(r)}/>)}</View>
    <View style={s.row}>{panes.map(x=><Action key={x} title={x==='ownerCatalog'?ownerCatalogTitle(locale):t[x]}
      press={()=>setPane(x)} style={style} selected={visiblePane===x}/>)}</View>
    {visiblePane==='production'&&<View style={s.row}>{stations.map(x=><Action key={x.stationId} title={x.stationName}
      press={()=>setStation(x.stationId)} style={style} selected={station===x.stationId}/>)}</View>}
    {openQueue&&!!visiblePane&&<OperationPanels key={JSON.stringify([me.userId,loc])} owner={mode==='OWNER'} api={api}
      userId={me.userId} loc={loc} pane={visiblePane} station={station}
      locale={locale} style={style} onExpired={onExpired} onTicketPane={openTicketPane} inboxLink={pushOpen?.loc===loc?pushOpen:undefined}/>}
  </View>;
}

function OperationPanels({api,userId,loc,pane,station,locale,style,onExpired,owner,onTicketPane,inboxLink}:{api:Client;owner:boolean;onTicketPane:()=>void;inboxLink?:{id:string;nonce:number};userId:string;loc:string;pane:Pane;station:string;locale:Language;style:Layout;onExpired:()=>void}){
  if(!openQueue)return null;
  return <ConnectedPanel api={api} owner={owner} queue={openQueue} userId={userId} loc={loc} pane={pane} station={station} locale={locale} style={style} onExpired={onExpired} onTicketPane={onTicketPane} inboxLink={inboxLink}/>;
}

function ConnectedPanel({api,queue,userId,loc,pane,station,locale,style,onExpired,owner,onTicketPane,inboxLink}:{api:Client;owner:boolean;onTicketPane:()=>void;inboxLink?:{id:string;nonce:number};queue:ReturnType<typeof nativeQueue>;userId:string;loc:string;pane:Pane;station:string;locale:Language;style:Layout;onExpired:()=>void}){
  const tx=useCommand(api,queue,userId,loc);
  const openStaffReceipts=useCallback(async()=>(await queue()).staffReceipts,[queue]);
  const updates=useLocationUpdates(api,queue,userId,loc,onExpired);
  const [showInbox,setShowInbox]=useState(Boolean(inboxLink));
  useEffect(()=>{if(inboxLink)setShowInbox(true);},[inboxLink]);
  const [noticeTicket,setNoticeTicket]=useState<{id:string;nonce:number}>();
  const [adminTab,setAdminTab]=useState<'catalog'|'staff'|'settings'>('catalog');
  const [position,setPosition]=useState('');
  const [showDetails,setShowDetails]=useState(false);
  const [guestText,setGuestText]=useState('');
  const [ticketNote,setTicketNote]=useState('');
  const [generation,setGeneration]=useState(0);
  const [acknowledged,setAcknowledged]=useState<{ticket:string;seq:number;versions:Record<string,number>}>();
  const [confirmConflict,setConfirmConflict]=useState<string>();
  const [receiptUnconfirmed,setReceiptUnconfirmed]=useState<string>();
  const [localTicket,setLocalTicket]=useState<{id:string;position:string}>();
  const [ticketAck,setTicketAck]=useState<string>();
  const [unitRevision,setUnitRevision]=useState(0);
  const [reviewUnit,setReviewUnit]=useState<string>();
  const [confirmSeparate,setConfirmSeparate]=useState<string>();
  const [createFailed,setCreateFailed]=useState(false);
  const [dayReview,setDayReview]=useState<{key:string;day?:{id:string;date:string}}>();
  const onOrderAcknowledged=useCallback((route:string,created?:string)=>{
    if(created){setTicketAck(created);setGeneration(n=>n+1);return;}
    if(route.startsWith('/production/units/')){setUnitRevision(n=>n+1);return;}
    const ticket=/^\/tickets\/([^/]+)\/orders$/.exec(route)?.[1];
    if(ticket)setAcknowledged(old=>{
      const seq=(old?.seq??0)+1;
      return {ticket,seq,versions:{...old?.versions,[ticket]:seq}};
    });
  },[]);
  const orders=useOrderOutbox(api,queue,userId,loc,onOrderAcknowledged,onExpired);
  const warmDay=orders.readBusinessDay;
  useEffect(()=>{if(pane==='tickets')void warmDay().catch(()=>{});},[pane,warmDay]);

  const t=labels[locale],o=operations[locale],e=extra[locale];
  const submit=async (route?:string,body?:Record<string,unknown>)=>{
    const out=await tx.submit(route,body);
    if(out?.state==='committed'){setPosition('');setGeneration(n=>n+1);}
    if(out?.state==='quarantined' && out.code==='UNAUTHENTICATED')onExpired();
    return out;
  };
  const orderEnabled=orders.ready&&!orders.failed&&tx.loaded&&!tx.busy&&!tx.job;
  const canMutate=orderEnabled&&!orders.pending.length&&!orders.tickets.length&&!orders.units.length;
  const queueText=outboxLabels[locale];
  const code=tx.result?.state==='blocked'?tx.result.code:undefined;
  const message=tx.job?o.recovery:tx.result?.state==='committed'?o.committed:
    code==='DAY_CLOSED'?o.closed:code && ['PRICE_CHANGED','PRODUCT_UNAVAILABLE','ROUTE_UNAVAILABLE'].includes(code)?o.updated:(code?.endsWith('CONFLICT')||code==='REFRESH_REQUIRED')?o.conflict:code?explain(new Failure(code),t):null;
  const ticketText=ticketQueueLabels[locale],card=ticketCardLabels[locale];
  const extras=ticketDetails(guestText,ticketNote);
  const draftTicket=pane==='tickets'?localTicket:undefined;
  return <View style={s.section}>
    <Text accessibilityLiveRegion="polite" style={{color:style.ink}}>
      {profileLabels[locale][updates.connection.state]}
      {updates.connection.state!=='online'&&updates.connection.last?` · ${profileLabels[locale].last}: ${new Date(updates.connection.last).toLocaleTimeString(formats[locale],{hour:'2-digit',minute:'2-digit'})}`:''}
    </Text>
    <Action title={inboxLabels[locale].title} style={style} selected={showInbox} press={()=>setShowInbox(x=>!x)}/>
    <View style={showInbox?s.section:{display:'none'}}>
      <PushPreferences api={api} userId={userId} loc={loc} locale={locale} theme={style}/>
    </View>
    {showInbox && <Inbox key={inboxLink?.nonce} initialNotice={inboxLink?.id} api={api} userId={userId} loc={loc} locale={locale} style={style} revision={updates.revision} onExpired={onExpired} canOpenTicket={!localTicket}
      openTicket={id=>{setNoticeTicket(old=>({id,nonce:(old?.nonce??0)+1}));setShowInbox(false);onTicketPane();}}/>}
    <View style={showInbox?{display:'none'}:s.section}>
    {pane==='tickets' && <View style={[s.panel,{backgroundColor:style.panel}]}>
      <TextInput accessibilityLabel={o.position} value={position} onChangeText={value=>{setPosition(value);setCreateFailed(false);}} placeholder={o.position}
        placeholderTextColor={style.muted} maxLength={80} editable={orderEnabled}
        style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
      <Action title={card.details} style={style} selected={showDetails} press={()=>setShowDetails(x=>!x)}/>
      {showDetails&&<>
        <TextInput accessibilityLabel={card.guests} value={guestText} onChangeText={setGuestText} placeholder={card.guests}
          placeholderTextColor={style.muted} maxLength={3} keyboardType="number-pad" editable={orderEnabled}
          style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
        <TextInput accessibilityLabel={o.note} value={ticketNote} onChangeText={setTicketNote} placeholder={o.note}
          placeholderTextColor={style.muted} maxLength={250} editable={orderEnabled} multiline style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
      </>}
      <Action title={o.create} style={style} disabled={!position.trim()||!extras||!orderEnabled||orders.tickets.some(x=>x.position===position.trim())}
        press={()=>{if(!extras)return;const name=position.trim(),oldGuests=guestText,oldNote=ticketNote;
          void orders.createTicket(name,extras).then(id=>{
            if(id){
              setLocalTicket({id,position:name});setPosition(value=>value.trim()===name?'':value);
              setGuestText(value=>value===oldGuests?'':value);setTicketNote(value=>value===oldNote?'':value);
              setShowDetails(false);setCreateFailed(false);
            }else setCreateFailed(true);
          });
        }}/>
      {createFailed && <Text accessibilityRole="alert" style={{color:style.ink}}>{ticketText.failed}</Text>}
    </View>}
    {updates.updated && <Text accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>{e.sync}</Text>}
    {message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>{message}</Text>}
    {tx.job && <Action title={o.recover} style={style} disabled={!tx.loaded||tx.busy} press={()=>void submit()}/>}
    {acknowledged && <Text accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>#{acknowledged.ticket.slice(0,8)} · {queueText.ack}</Text>}
    {orders.failed && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{queueText.error}</Text>}
    {ticketAck && <Text accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>{ticketText.ack}</Text>}
    {pane==='tickets' && orders.tickets.map(row=><View key={row.key} style={s.section}>
      <Action title={`${row.position} · ${queueText[row.state]}`} style={style} selected={draftTicket?.id===row.id}
        press={()=>setLocalTicket({id:row.id,position:row.position})}/>
      {row.state==='CONFLICT' && row.error==='DUPLICATE_POSITION' && <>
        <Text accessibilityRole="alert" style={{color:style.ink}}>{o.duplicate}</Text>
        <Action title={confirmSeparate===row.key?ticketText.confirm:o.confirm} style={style} disabled={!orderEnabled}
          press={()=>{if(confirmSeparate!==row.key){setConfirmSeparate(row.key);return;}
            void orders.confirmDuplicate(row.key).then(ok=>{if(ok)setConfirmSeparate(undefined);});}}/>
      </>}
      {(row.state==='FAILED'||row.state==='PAUSED') &&
        <Action title={queueText.receipt} style={style}
          press={()=>void orders.recoverHeld(row.key).then(ok=>{if(ok!==undefined)setReceiptUnconfirmed(ok?undefined:row.key);})}/>}
      {receiptUnconfirmed===row.key && <Text accessibilityRole="alert" style={{color:style.ink}}>{queueText.unconfirmed}</Text>}
      {row.state==='CONFLICT' && (row.error==='DAY_CLOSED'||row.error==='BUSINESS_DAY_CHANGED') && <>
        <Text accessibilityRole="alert" style={{color:style.ink}}>{row.error==='DAY_CLOSED'?o.closed:ticketText.changedDay}</Text>
        <Action title={dayReview?.key===row.key&&dayReview.day?`${ticketText.useDay}: ${dayReview.day.date}`:ticketText.checkDay}
          style={style} disabled={!orderEnabled} press={()=>{
          if(dayReview?.key===row.key&&dayReview.day){
            void orders.replanTicketDay(row.key,dayReview.day).then(ok=>setDayReview(ok?undefined:{key:row.key}));return;
          }
          void orders.readBusinessDay().then(day=>setDayReview({key:row.key,day})).catch(()=>setDayReview({key:row.key}));
        }}/>
        {dayReview?.key===row.key&&!dayReview.day&&<Text accessibilityRole="alert" style={{color:style.ink}}>{ticketText.noDay}</Text>}
      </>}
    </View>)}
    {draftTicket && <View style={[s.panel,{backgroundColor:style.panel}]}>
      <Action title={t.back} style={style} press={()=>setLocalTicket(undefined)}/>
      <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>{draftTicket.position} · {orders.tickets.some(x=>x.id===draftTicket.id)?ticketText.local:ticketText.ack}</Text>
      <OrderDraft key={`${draftTicket.id}:${acknowledged?.versions[draftTicket.id]??0}`} ticket={draftTicket.id} api={api} loc={loc}
        locale={locale} style={style} enabled={orderEnabled&&!orders.pending.some(x=>x.ticket===draftTicket.id)}
        online={!orders.tickets.some(x=>x.id===draftTicket.id)} enqueue={orders.enqueue} open={queue} userId={userId} onExpired={onExpired}/>
    </View>}
    {orders.pending.map(row=><View key={row.key} style={s.section}>
      <Text accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>
        #{row.ticket.slice(0,8)} · {queueText[row.state]}
      </Text>
      {(row.state==='FAILED'||row.state==='PAUSED') &&
        <Action title={queueText.receipt} style={style}
          press={()=>void orders.recoverHeld(row.key).then(ok=>{if(ok!==undefined)setReceiptUnconfirmed(ok?undefined:row.key);})}/>}
      {receiptUnconfirmed===row.key && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{queueText.unconfirmed}</Text>}
      {row.state==='CONFLICT' && canReviewOrder(row.error) &&
        <Action title={confirmConflict===row.key?queueText.confirm:queueText.review}
          style={style} press={()=>{if(confirmConflict!==row.key){setConfirmConflict(row.key);return;}
            void orders.discardConflict(row.key).then(ok=>{if(ok){setConfirmConflict(undefined);setGeneration(n=>n+1);}});}}/>}
    </View>)}
    {pane==='production' && orders.units.map(row=><View key={row.key} style={s.section}>
      <Text accessibilityLiveRegion="polite" style={{color:style.ink}}>
        #{row.id.slice(0,8)} · {row.action==='start'?o.start:o.ready} · {row.state==='CONFLICT'?productionQueueLabels[locale].review:row.state==='FAILED'?queueText.unconfirmed:queueText[row.state]}
      </Text>
      {(row.state==='FAILED'||row.state==='PAUSED') &&
        <Action title={queueText.receipt} style={style}
          press={()=>void orders.recoverHeld(row.key).then(ok=>{if(ok!==undefined)setReceiptUnconfirmed(ok?undefined:row.key);})}/>}
      {receiptUnconfirmed===row.key && <Text accessibilityRole="alert" style={{color:style.ink}}>{queueText.unconfirmed}</Text>}
      {row.state==='CONFLICT' && ['STATE_CONFLICT','NOT_FOUND'].includes(row.error??'') &&
        <Action title={reviewUnit===row.key?productionQueueLabels[locale].confirm:productionQueueLabels[locale].review}
          style={style} disabled={!orderEnabled} press={()=>{if(reviewUnit!==row.key){setReviewUnit(row.key);return;}
            void orders.dismissUnitConflict(row.key).then(ok=>{if(ok){setReviewUnit(undefined);setUnitRevision(n=>n+1);}});}}/>}
    </View>)}
    {(orders.pending.length>0||orders.tickets.length>0||orders.units.length>0||orders.failed) &&
      <Action title={queueText.check} style={style} press={()=>void orders.pump()}/>}

    {pane==='ownerCatalog'&&<>
      <View style={s.row}>
        <Action title={ownerCatalogTitle(locale)} style={style} selected={adminTab==='catalog'} press={()=>setAdminTab('catalog')}/>
        <Action title={ownerStaffTitle(locale)} style={style} selected={adminTab==='staff'} press={()=>setAdminTab('staff')}/>
        <Action title={ownerSettingsTitle(locale)} style={style} selected={adminTab==='settings'} press={()=>setAdminTab('settings')}/>
      </View>
      {adminTab==='staff'?<OwnerStaff key={JSON.stringify([userId,loc,generation])} api={api} loc={loc} userId={userId} locale={locale} theme={style}
        enabled={canMutate} submit={submit} onExpired={onExpired} openReceipts={openStaffReceipts}/>:adminTab==='settings'?
        <OwnerSettings key={JSON.stringify([userId,loc,generation])} api={api} loc={loc} userId={userId} locale={locale} theme={style}
          enabled={canMutate} submit={submit} onExpired={onExpired}/>:
        <OwnerCatalog key={generation} api={api} loc={loc} userId={userId} locale={locale} theme={style} enabled={canMutate}
          submit={submit} onExpired={onExpired}/>}
    </>}
    {pane!=='ownerCatalog'&&!draftTicket && (pane!=='production'||station) && <Panels key={JSON.stringify([pane,station,generation,pane==='tickets'?noticeTicket?.nonce:undefined])} api={api} owner={owner}
      initialTicket={pane==='tickets'?noticeTicket?.id:undefined} onDismissTicket={()=>setNoticeTicket(undefined)} loc={loc} pane={pane} station={station}
      locale={locale} style={style} onExpired={onExpired} canMutate={canMutate} position={position} submit={submit} onRefresh={updates.acknowledge} open={queue} userId={userId}
      orderEnabled={orderEnabled} pendingOrders={orders.pending} enqueueOrder={orders.enqueue} acknowledged={acknowledged}
      pendingUnits={orders.units} enqueueUnit={orders.enqueueUnit} unitRevision={unitRevision} remoteRevision={updates.revision}/>}
    </View>
  </View>;
}
const productionQueueLabels={
  lo:{review:'ກວດສະຖານະຈານຄືນ',confirm:'ຍົກຄຳສັ່ງທີ່ຖືກປະຕິເສດ ແລະ ໂຫຼດໃໝ່',provisional:'ລໍຖ້າເຊີບເວີຢືນຢັນ',failed:'ເກັບຄຳສັ່ງເຂົ້າຄິວບໍ່ໄດ້'},
  th:{review:'ตรวจสถานะจานอีกครั้ง',confirm:'ทิ้งคำสั่งที่ถูกปฏิเสธและโหลดใหม่',provisional:'รอเซิร์ฟเวอร์ยืนยัน',failed:'เก็บคำสั่งเข้าคิวไม่ได้'},
  en:{review:'Review the portion status',confirm:'Dismiss the rejected update and refresh',provisional:'Waiting for server confirmation',failed:'Could not queue this update'},
};
const ticketCardLabels={
  lo:{details:'ເພີ່ມຈຳນວນຄົນ ຫຼືໝາຍເຫດ',guests:'ຈຳນວນຄົນ',all:'ບິນເປີດທັງໝົດ',ready:'ມີຈານພ້ອມ',bill:'ຂໍບິນແລ້ວ',noRoute:'ບໍ່ພົບຈຸດຜະລິດ',route:'ສົ່ງໄປ'},
  th:{details:'เพิ่มจำนวนคนหรือหมายเหตุ',guests:'จำนวนคน',all:'บิลเปิดทั้งหมด',ready:'มีจานพร้อม',bill:'ขอบิลแล้ว',noRoute:'ไม่พบจุดผลิต',route:'ส่งไป'},
  en:{details:'Add guest count or note',guests:'Guest count',all:'All open tickets',ready:'Has ready portions',bill:'Bill requested',noRoute:'No available station',route:'Destination'},
};
const ticketQueueLabels={
  lo:{local:'ບິນໃນເຄື່ອງ · ຍັງບໍ່ຢືນຢັນ',ack:'ລະບົບຢືນຢັນບິນແລ້ວ',confirm:'ຢືນຢັນອີກຄັ້ງ: ເປີດບິນແຍກສຳລັບໂຕະນີ້',failed:'ເກັບບິນບໍ່ໄດ້ · ກວດເນັດ ແລະ ມື້ຂາຍ',changedDay:'ມື້ຂາຍປ່ຽນແລ້ວ · ບິນນີ້ຍັງບໍ່ຖືກສົ່ງ',checkDay:'ກວດມື້ຂາຍປັດຈຸບັນ',useDay:'ຢືນຢັນໃຊ້ມື້ຂາຍ',noDay:'ຍັງກວດຢືນຢັນມື້ຂາຍບໍ່ໄດ້'},
  th:{local:'บิลในเครื่อง · ยังไม่ยืนยัน',ack:'เซิร์ฟเวอร์ยืนยันบิลแล้ว',confirm:'ยืนยันอีกครั้ง: เปิดบิลแยกสำหรับโต๊ะนี้',failed:'เก็บบิลไม่ได้ · ตรวจอินเทอร์เน็ตและวันขาย',changedDay:'วันขายเปลี่ยนแล้ว · บิลนี้ยังไม่ส่ง',checkDay:'ตรวจวันขายปัจจุบัน',useDay:'ยืนยันใช้วันขาย',noDay:'ยังยืนยันวันขายไม่ได้'},
  en:{local:'Local ticket · not confirmed',ack:'Server confirmed the ticket',confirm:'Confirm again: open a separate ticket for this table',failed:'Could not queue this ticket · check internet and the sales day',changedDay:'The sales day changed · this ticket was not sent',checkDay:'Check the current sales day',useDay:'Confirm the new sales day',noDay:'The sales day could not be verified'},
};
const outboxLabels={
  lo:{ack:'ລະບົບຮັບອໍເດີແລ້ວ',error:'ອ່ານຄິວອໍເດີບໍ່ໄດ້',QUEUED:'ລໍສົ່ງ · ລະບົບຍັງບໍ່ຢືນຢັນ',SENDING:'ກຳລັງສົ່ງ · ລໍຢືນຢັນ',CONFLICT:'ສົ່ງບໍ່ໄດ້ · ກວດບິນ ຫຼືເມນູໃໝ່',FAILED:'ຍັງບໍ່ຮູ້ວ່າຄົວໄດ້ຮັບບໍ່ · ແຈ້ງເຈົ້າຂອງ ແລະຢ່າສົ່ງຊ້ຳ',PAUSED:'ຢຸດສົ່ງ · ກວດສິດບັນຊີ',review:'ເປີດຮ່າງໃຫ້ກວດຄືນ',confirm:'ຢືນຢັນ: ເກັບຮ່າງໄວ້ ແຕ່ບໍ່ສົ່ງລາຍການເກົ່າອີກ',check:'ກວດຄິວອໍເດີ',queueOffline:'ເກັບໄວ້ສົ່ງເມື່ອເນັດກັບມາ',receipt:'ກວດໃບຢືນຢັນຈາກລະບົບ',unconfirmed:'ຍັງກວດຢືນຢັນບໍ່ໄດ້. ຢ່າສົ່ງຊ້ຳ.',reject:'ເຂົ້າຄິວບໍ່ໄດ້ · ຮ່າງຍັງຢູ່'},
  th:{ack:'ระบบรับออเดอร์แล้ว',error:'อ่านคิวออเดอร์ไม่ได้',QUEUED:'รอส่ง · ระบบยังไม่ยืนยัน',SENDING:'กำลังส่ง · รอยืนยัน',CONFLICT:'ส่งไม่ได้ · ตรวจบิลหรือเมนูอีกครั้ง',FAILED:'ยังไม่ทราบว่าครัวได้รับหรือไม่ · แจ้งเจ้าของและอย่าส่งซ้ำ',PAUSED:'หยุดส่ง · ตรวจสิทธิ์บัญชี',review:'เปิดร่างให้ตรวจใหม่',confirm:'ยืนยัน: เก็บร่างไว้ แต่ไม่ส่งรายการเดิมอีก',check:'ตรวจคิวออเดอร์',queueOffline:'เก็บไว้ส่งเมื่อเน็ตกลับมา',receipt:'ตรวจใบยืนยันจากระบบ',unconfirmed:'ยังยืนยันไม่ได้ อย่าส่งซ้ำ',reject:'เข้าคิวไม่ได้ · ยังเก็บร่างไว้'},
  en:{ack:'Server accepted the order',error:'Could not read the order queue',QUEUED:'Queued · not confirmed by the server',SENDING:'Sending · waiting for confirmation',CONFLICT:'Rejected · review the ticket or catalog',FAILED:'Delivery unknown · contact the owner and do not resend',PAUSED:'Paused · check account access',review:'Unlock draft for review',confirm:'Confirm: keep the draft and stop retrying the rejected order',check:'Check order queue',queueOffline:'Queue until connected',receipt:'Look up server receipt',unconfirmed:'Still unconfirmed. Do not resend.',reject:'Could not queue the order · draft kept'},
};
const inboxLabels={
  lo:{title:'ແຈ້ງເຕືອນ',unread:'ຍັງບໍ່ອ່ານ',read:'ອ່ານແລ້ວ',mark:'ໝາຍວ່າອ່ານແລ້ວ',order:'ອໍເດີໃໝ່',details:'ເບິ່ງລາຍລະອຽດ',ticket:'ເປີດບິນ',noDetails:'ບໍ່ມີລາຍລະອຽດບິນ.',routing:'ສົ່ງອໍເດີບໍ່ໄດ້: ບໍ່ມີຈຸດຜະລິດທີ່ໃຊ້ໄດ້'},
  th:{title:'การแจ้งเตือน',unread:'ยังไม่ได้อ่าน',read:'อ่านแล้ว',mark:'ทำเครื่องหมายว่าอ่านแล้ว',order:'ออเดอร์ใหม่',details:'ดูรายละเอียด',ticket:'เปิดบิล',noDetails:'ไม่มีรายละเอียดบิล',routing:'ส่งออเดอร์ไม่ได้: ไม่มีจุดผลิตที่ใช้งานได้'},
  en:{title:'Notifications',unread:'Unread',read:'Read',mark:'Mark as read',order:'New production order',details:'View details',ticket:'Open ticket',noDetails:'No ticket details available.',routing:'Order blocked: no available station'},
};
type Notice={id:string;type:'production.ready'|'ticket.bill_requested'|'order.submitted'|'production.rerouted'|'routing.unavailable';occurredAt:string;readAt:string|null};
type NoticeDetail=Notice&{affectedProduct?:string;tickets:{ticketId:string|null;ticketNo:number;position:string;stationNames:string[]}[]};
type InboxPage={notifications:Notice[];unreadCount:number;nextCursor:number|null};
function Inbox({api,userId,loc,locale,style,revision,onExpired,openTicket,canOpenTicket,initialNotice}:{
  api:Client;userId:string;loc:string;locale:Language;style:Layout;revision:number;onExpired:()=>void;openTicket:(id:string)=>void;canOpenTicket:boolean;initialNotice?:string;
}){
  const t=labels[locale],o=operations[locale],n=inboxLabels[locale];
  const [page,setPage]=useState<InboxPage>();
  const [before,setBefore]=useState<number>();
  const [manual,refresh]=useState(0);
  const [pending,setPending]=useState(true);
  const [error,setError]=useState<unknown>();
  const [marking,setMarking]=useState<string>();
  const [chosen,setChosen]=useState<string|undefined>(initialNotice);
  const [detail,setDetail]=useState<NoticeDetail>();
  const [detailError,setDetailError]=useState<unknown>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: live revisions recheck ticket/station access before showing detail
  useEffect(()=>{
    let current=true;
    setDetail(undefined);setDetailError(undefined);
    if(chosen)void api.read<NoticeDetail>(`/notifications/${chosen}`,'GET',{loc,userId})
      .then(data=>{if(current){if(data.id!==chosen)throw new Failure('NOT_FOUND');setDetail(data);}}).catch(e=>{
        if(!current)return;
        setDetailError(e);
        if(e instanceof Failure&&e.code==='UNAUTHENTICATED')onExpired();
      });
    return ()=>{current=false;};
  },[api,loc,userId,chosen,revision,onExpired]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision and manual refresh invalidate this server page
  useEffect(()=>{
    let active=true;
    setPending(true);setError(undefined);
    api.read<InboxPage>('/notifications','GET',{loc,userId,query:{before}}).then(value=>{
      if(active)setPage(value);
    }).catch(e=>{
      if(!active)return;
      setPage(undefined);setError(e);
      if(e instanceof Failure&&['UNAUTHENTICATED','FORBIDDEN'].includes(e.code))onExpired();
    }).finally(()=>{if(active)setPending(false);});
    return ()=>{active=false;};
  },[api,userId,loc,before,manual,revision,onExpired]);
  async function mark(id:string){
    setMarking(id);setError(undefined);
    try{
      await api.read(`/notifications/${id}/read`,'PATCH',{loc,userId});
      refresh(n=>n+1);
    }catch(e){
      setError(e);
      if(e instanceof Failure&&['UNAUTHENTICATED','FORBIDDEN'].includes(e.code))onExpired();
      if(e instanceof Failure&&['FORBIDDEN','NOT_FOUND','SCOPE_CHANGED'].includes(e.code))setPage(undefined);
    }finally{setMarking(undefined);}
  }
  const noticeRows=page?.notifications??[];
  const shown=detail&&!noticeRows.some(x=>x.id===detail.id)?[detail,...noticeRows]:noticeRows;
  const empty=emptyFeedback(locale,'inbox',{count:shown.length,pending,failed:error!==undefined});
  return <View style={[s.panel,{backgroundColor:style.panel}]}>
    <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>{n.title}</Text>
    <Action title={t.refresh} style={style} disabled={pending||Boolean(marking)} press={()=>{setChosen(undefined);setBefore(undefined);refresh(x=>x+1);}}/>
    {error!==undefined && <Text accessibilityRole="alert" style={{color:style.ink}}>{explain(error,t)}</Text>}
    {pending && <BusyIndicator accessibilityLabel={t.wait} color={style.brand}/>}
    {!pending && page && <>
      <Text accessibilityLiveRegion="polite" style={{color:style.ink}}>{n.unread}: {page.unreadCount}</Text>
      {empty && <Text style={{color:style.ink}}>{empty}</Text>}
      {shown.map(item=><View key={item.id} style={s.section}>
        <Text style={[s.copy,{color:style.ink}]}>{item.type==='production.ready'?o.ready:item.type==='ticket.bill_requested'?o.request:item.type==='production.rerouted'?rerouteNotice(locale):item.type==='routing.unavailable'?n.routing:n.order} · {item.readAt?n.read:n.unread}</Text>
        <Text style={{color:style.ink}}>{new Date(item.occurredAt).toLocaleString(locale)}</Text>
        <Action title={n.details} style={style} selected={chosen===item.id} press={()=>setChosen(chosen===item.id?undefined:item.id)}/>
        {chosen===item.id&&(detailError!==undefined?<Text accessibilityRole="alert" style={{color:style.ink}}>{explain(detailError,t)}</Text>:
          detail?.id===item.id?<View style={s.section}>
            {!!detail.affectedProduct&&<Text style={{color:style.ink}}>{detail.affectedProduct}</Text>}
            {!detail.tickets.length&&<Text style={{color:style.ink}}>{n.noDetails}</Text>}
            {detail.tickets.map(ticket=><View key={ticket.ticketNo} style={s.section}>
              <Text style={{color:style.ink}}>#{ticket.ticketNo} · {ticket.position}</Text>
              {!!ticket.stationNames.length&&<Text style={{color:style.ink}}>{ticket.stationNames.join(' · ')}</Text>}
              {ticket.ticketId&&<Action title={n.ticket} style={style} disabled={!canOpenTicket}
                press={()=>{if(ticket.ticketId)openTicket(ticket.ticketId);}}/>}
            </View>)}
          </View>:<BusyIndicator accessibilityLabel={t.wait} color={style.brand}/>)}
        {!item.readAt && <Action title={n.mark} style={style} disabled={Boolean(marking)} press={()=>void mark(item.id)}/>}
      </View>)}
      {page.nextCursor!==null && <Action title={t.more} style={style} disabled={Boolean(marking)} press={()=>setBefore(page.nextCursor??undefined)}/>}
    </>}
  </View>;
}
const kdsLabels={
  lo:{all:'ທຸກມື້',day:'24 ຊົ່ວໂມງຫຼ້າສຸດ',week:'7 ມື້ຫຼ້າສຸດ',wait:'ລໍເຮັດ',preparing:'ກຳລັງເຮັດ',
    whole:'ລວມທັງຈຸດ',batch:'ຮອບສົ່ງ',elapsed:'ເວລາຜ່ານໄປ',finished:'ສຳເລັດເວລາ',allPending:'ເລືອກຈານລໍເຮັດ',allPreparing:'ເລືອກຈານກຳລັງເຮັດ'},
  th:{all:'ทุกวัน',day:'24 ชั่วโมงล่าสุด',week:'7 วันล่าสุด',wait:'รอทำ',preparing:'กำลังทำ',
    whole:'รวมทั้งจุด',batch:'รอบส่ง',elapsed:'เวลาที่ผ่านไป',finished:'เวลาจบงาน',allPending:'เลือกจานที่รอทำ',allPreparing:'เลือกจานที่กำลังทำ'},
  en:{all:'All dates',day:'Last 24 hours',week:'Last 7 days',wait:'Pending',preparing:'Preparing',
    whole:'Whole station',batch:'Order round',elapsed:'Elapsed',finished:'Finished at',allPending:'Select pending portions',allPreparing:'Select preparing portions'},
};
function Panels({api,loc,pane,station,locale,style,onExpired,canMutate:allowMutation,position,submit,onRefresh,open,userId,orderEnabled,pendingOrders,enqueueOrder,acknowledged,pendingUnits,enqueueUnit,unitRevision,remoteRevision,owner,initialTicket,onDismissTicket}:{
  api:Client;loc:string;pane:Pane;station:string;locale:Language;style:Layout;onExpired:()=>void;
  canMutate:boolean;position:string;onRefresh:()=>void;submit:Submit;open:Local;userId:string;
  orderEnabled:boolean;pendingOrders:PendingOrder[];enqueueOrder:Enqueue;acknowledged?:{versions:Record<string,number>};
  pendingUnits:PendingUnit[];enqueueUnit:EnqueueUnit;unitRevision:number;remoteRevision:number;owner:boolean;initialTicket?:string;onDismissTicket:()=>void;
}){
  const t=labels[locale],o=operations[locale],e=extra[locale],k=kdsLabels[locale],card=ticketCardLabels[locale];
  const [ticket,setTicket]=useState<string|undefined>(initialTicket);
  const [state,stage]=useState<Page>();
  const [savedAt,setSavedAt]=useState<number>();
  const [error,setError]=useState<unknown>();
  const [pending,setPending]=useState(true);
  const canMutate=allowMutation&&savedAt===undefined&&!pending&&error===undefined;
  const [reload,refresh]=useState(0);
  const [cursor,setCursor]=useState<string|number|null>(null);
  const [searchText,setSearchText]=useState('');
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState<string>();
  const [ticketView,setTicketView]=useState<'ALL'|'READY'|'BILL_REQUESTED'>('ALL');
  const [timeWindow,setTimeWindow]=useState<'all'|'24h'|'7d'>('all');
  const [clock,setClock]=useState(Date.now);
  const [selection,selectUnit]=useState<Unit[]>([]);
  const [rerouting,setRerouting]=useState<string>();
  const [unitSubmissionError,setUnitSubmissionError]=useState(false);
  const [merge,setMerge]=useState(false);
  const [voiding,setVoiding]=useState<string>();
  const [reason,setReason]=useState('');
  const [product,setProduct]=useState<AvailabilityProduct>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the refresh counter forces a new request with the same scope
  useEffect(()=>{
    let active=true;
    const load=async():Promise<Page>=>{
      if(ticket) return {kind:'detail',value:await api.read<Detail>(`/tickets/${ticket}`,'GET',{loc,userId})};
      const query={after:cursor??undefined,search:search||undefined,limit:24};
      if(pane==='tickets'){
        const page=await api.read<{tickets:TicketSummary[];nextCursor:number|null}>('/tickets','GET',{loc,userId,query:{...query,view:ticketView}});
        return {kind:'tickets',rows:page.tickets,next:page.nextCursor};
      }
      if(pane==='catalog'){
        const page=await api.read<Catalog&{nextCursor:string|null}>('/products','GET',{loc,userId,query});
        return {kind:'catalog',rows:page.products,next:page.nextCursor};
      }
      if(filter==='AVAILABILITY') return {kind:'availability',value:await api.read<{
        catalogVersion:number;products:AvailabilityProduct[];nextCursor:string|null
      }>(`/stations/${station}/availability`,'GET',{loc,query:{after:cursor??undefined}})};
      const page=await api.read<{units:Unit[];nextCursor:string|null;counts:{pending:number;preparing:number};asOf:number}>(
        `/stations/${station}/tasks`,'GET',{loc,userId,query:{after:cursor??undefined,status:filter,
          search:search||undefined,window:timeWindow,limit:48}});
      return {kind:'production',rows:page.units,next:page.nextCursor,counts:page.counts,asOf:page.asOf,receivedAt:Date.now()};
    };
    const input=pane==='production'&&filter==='AVAILABILITY'?load().then(value=>({value,savedAt:undefined})):
      cachedRead(open,{userId,locationId:loc},JSON.stringify(pane==='production'?['kds-v2',station,filter,cursor,search,timeWindow]:['pages-v2',pane,ticket,cursor,search,ticketView]),load);
    input.then(x=>{if(active){stage(x.value);setSavedAt(x.savedAt);}}).catch(e=>{
      if(!active)return;
      if(e instanceof Failure&&['UNAUTHENTICATED','FORBIDDEN'].includes(e.code)){onExpired();return;}
      setError(e);
    }).finally(()=>{if(active)setPending(false);});
    return ()=>{active=false;};
  },[api,loc,pane,station,ticket,reload,cursor,search,filter,timeWindow,ticketView,onExpired,open,userId]);
  function change(next:()=>void){setPending(true);stage(undefined);setError(undefined);selectUnit([]);setProduct(undefined);setReason('');setRerouting(undefined);next();}
  function choose(x:Unit){
    selectUnit(old=>old.some(u=>u.id===x.id)?old.filter(u=>u.id!==x.id):
      old.length<25 && (!old.length||(old[0].status===x.status&&old[0].ticketId===x.ticketId))?[...old,x]:old);
  }
  function chooseGroup(rows:Unit[],status:'PENDING'|'PREPARING'){
    const eligible=rows.filter(u=>u.status===status&&!pendingUnits.some(p=>p.id===u.id)).slice(0,25);
    if(!eligible.length)return;
    selectUnit(old=>old.length===eligible.length&&eligible.every(u=>old.some(x=>x.id===u.id))?[]:eligible);
  }
  useEffect(()=>{
    if(pane!=='production'||filter||savedAt!==undefined)return;
    setClock(Date.now());
    const timer=setInterval(()=>setClock(Date.now()),15000);
    return ()=>clearInterval(timer);
  },[pane,filter,savedAt]);
  const confirmedRevision=ticket?acknowledged?.versions[ticket]??0:0;
  useEffect(()=>{if(confirmedRevision)refresh(n=>n+1);},[confirmedRevision]);
  useEffect(()=>{
    if(pane==='production'&&unitRevision){setPending(true);setError(undefined);selectUnit([]);refresh(n=>n+1);}
  },[pane,unitRevision]);
  const appliedRemote=useRef(0);
  useEffect(()=>{
    if(pane!=='production'||filter==='AVAILABILITY'||pending||selection.length||rerouting||
      appliedRemote.current===remoteRevision)return;
    appliedRemote.current=remoteRevision;
    setPending(true);setError(undefined);refresh(n=>n+1);
  },[pane,filter,pending,selection.length,rerouting,remoteRevision]);
  const bulkAction=selection[0]?.status==='PENDING'?'START':'READY';
  const empty=state&&state.kind!=='detail'?emptyFeedback(locale,state.kind,{
    count:state.kind==='availability'?state.value.products.length:state.rows.length,pending,failed:error!==undefined,
    filtered:Boolean(search||cursor!==null||(state.kind==='tickets'&&ticketView!=='ALL')||(state.kind==='production'&&filter)),
  }):undefined;
  return <View style={[s.panel,{backgroundColor:style.panel}]}>
    <View style={s.row}>
      {ticket && <Action title={t.back} press={()=>change(()=>{setTicket(undefined);onDismissTicket();})} style={style}/>}
      <Action title={t.refresh} press={()=>change(()=>{setCursor(null);refresh(reload+1);onRefresh();})} style={style} disabled={pending}/>
    </View>
    {!ticket&&(pane!=='production'||filter!=='AVAILABILITY')&&<View style={s.row}>
      <TextInput accessibilityLabel={e.search} value={searchText} onChangeText={setSearchText} maxLength={80}
        placeholder={e.search} placeholderTextColor={style.muted} style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
      <Action title={e.search} style={style} disabled={pending}
        press={()=>change(()=>{setCursor(null);setSearch(searchText.trim());refresh(reload+1);})}/>
    </View>}
    {pane==='tickets'&&!ticket&&<View style={s.row}>{(['ALL','READY','BILL_REQUESTED'] as const).map((view,i)=>
      <Action key={view} title={[card.all,card.ready,card.bill][i]} style={style} selected={view===ticketView} disabled={pending||view===ticketView}
        press={()=>change(()=>{setCursor(null);setTicketView(view);})}/>)}</View>}
    {pane==='production' && <View style={s.row}>
      {[[undefined,e.active],['READY',o.ready],['CANCELLED',e.history],['AVAILABILITY',e.availability]].map(([key,label])=>
        <Action key={label} title={label as string} style={style} selected={key===filter} disabled={pending||key===filter}
          press={()=>change(()=>{setFilter(key);setTimeWindow('all');setCursor(null);})}/>)}
    </View>}
    {pane==='production'&&(filter==='READY'||filter==='CANCELLED')&&<View style={s.row}>
      {(['all','24h','7d'] as const).map((period,index)=><Action key={period} title={[k.all,k.day,k.week][index]}
        style={style} selected={timeWindow===period} disabled={pending||period===timeWindow}
        press={()=>change(()=>{setCursor(null);setTimeWindow(period);})}/>)}
    </View>}
    {selection.length>1 && <Action title={`${bulkAction==='START'?o.start:o.ready} ×${selection.length}`} style={style} disabled={!canMutate}
      press={()=>void submit('/production/units/bulk',{action:bulkAction,units:selection.map(u=>({id:u.id,expectedVersion:u.version}))})}/>}
    {savedAt!==undefined && <Text style={[s.copy,{color:style.ink}]}>{localLabels[locale].stale} · {new Date(savedAt).toLocaleString(formats[locale])}</Text>}
    {pending && <BusyIndicator accessibilityLabel={t.wait} color={style.brand}/>}
    {error!==undefined && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{explain(error,t)}</Text>}
    {empty && <Text style={[s.copy,{color:style.ink}]}>{empty}</Text>}
    {state?.kind==='tickets' && state.rows.map(x=><Action key={x.id} title={`#${x.ticketNo} · ${x.position} · ${statusName(x.status,locale)}${x.readyCount?` · ${card.ready} ${x.readyCount}`:''}\n${o.total}: ${amount(x.itemSubtotalLak,locale)} · ${new Date(x.createdAt).toLocaleTimeString(formats[locale],{hour:'2-digit',minute:'2-digit'})}`}
      press={()=>change(()=>{setMerge(false);setVoiding(undefined);setReason('');setTicket(x.id);})} style={style}/>)}
    {state?.kind==='catalog' && state.rows.map(x=><Text key={x.id} style={[s.copy,{color:style.ink}]}>{x.name} · {amount(x.priceLak,locale)}</Text>)}
    {pane==='production'&&unitSubmissionError&&<Text accessibilityRole="alert" style={{color:style.ink}}>{productionQueueLabels[locale].failed}</Text>}
    {state?.kind==='production'&&<>
      {!filter&&<Text style={{color:style.ink}}>{k.whole}: {k.wait} {state.counts.pending} · {k.preparing} {state.counts.preparing}</Text>}
      {groupKds(state.rows).map(batch=>{
        const rows=batch.items.flatMap(item=>item.units);
        return <View key={batch.id} style={[s.panel,{backgroundColor:style.panel,borderColor:style.brand,borderWidth:1}]}>
          <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>#{batch.ticketNo} · {batch.position}</Text>
          <Text style={{color:style.ink}}>{k.batch} · {e.sent} {new Date(batch.submittedAt).toLocaleTimeString(formats[locale],{hour:'2-digit',minute:'2-digit'})}</Text>
          {!filter&&<View style={s.row}>{(['PENDING','PREPARING'] as const).map(status=>{
            const eligible=rows.filter(u=>u.status===status&&!pendingUnits.some(p=>p.id===u.id));
            return eligible.length>1?<Action key={status} title={status==='PENDING'?k.allPending:k.allPreparing} style={style}
              disabled={!canMutate} press={()=>chooseGroup(rows,status)}/>:null;
          })}</View>}
          {batch.items.map(item=><View key={item.id} style={s.section}>
            <Text style={[s.copy,{color:style.ink}]}>{item.name}{item.note?` · ${item.note}`:''}</Text>
            {item.units.map(x=>{
              const active=['PENDING','PREPARING'].includes(x.status);
              const hasPending=pendingUnits.some(u=>u.id===x.id);
              const now=state.asOf+(savedAt===undefined?Math.max(0,clock-state.receivedAt):0);
              const elapsed=unitElapsed(x,now);
              return <View key={x.id} style={s.row}>
                <Text style={{color:style.ink}}>#{x.ordinal} · {statusName(x.status,locale)}
                  {elapsed?` · ${k.elapsed} ${elapsed}`:x.finishedAt?` · ${k.finished} ${new Date(x.finishedAt).toLocaleString(formats[locale])}`:''}</Text>
                {active&&<>
                  <Action title={x.status==='PENDING'?o.start:o.ready} style={style}
                    disabled={!orderEnabled||pending||error!==undefined||hasPending} press={()=>{setUnitSubmissionError(false);
                      void enqueueUnit(x.id,x.status==='PENDING'?'start':'ready',x.version).then(ok=>{if(!ok)setUnitSubmissionError(true);});
                    }}/>
                  {owner&&x.status==='PENDING'&&<Action title={rerouteAction(locale)} selected={rerouting===x.id} style={style} disabled={!canMutate}
                    press={()=>setRerouting(rerouting===x.id?undefined:x.id)}/>}
                  {owner&&x.status==='PENDING'&&rerouting===x.id&&<OwnerReroute key={`${x.id}:${x.version}`} api={api} unit={x} station={station}
                    loc={loc} userId={userId} locale={locale} theme={style} enabled={canMutate} submit={submit} onExpired={onExpired}/>}
                  {hasPending&&<Text accessibilityLiveRegion="polite" style={{color:style.ink}}>{productionQueueLabels[locale].provisional}</Text>}
                  <Action title={e.pick} press={()=>choose(x)} selected={selection.some(u=>u.id===x.id)} style={style}
                    disabled={!canMutate||hasPending||(!!selection.length&&(selection[0].status!==x.status||selection[0].ticketId!==x.ticketId))}/>
                </>}
              </View>;
            })}
          </View>)}
        </View>;
      })}
    </>}
    {state && state.kind!=='detail' && state.kind!=='availability' && state.next!==null &&
      <Action title={t.more} press={()=>change(()=>setCursor(state.next))} style={style}/>}
    {state?.kind==='availability' && <View style={s.section}>
      {state.value.products.map(x=><Action key={x.id} title={`${x.name}${x.available===1?'':` · ${o.sold}`}`} style={style}
        selected={product?.id===x.id} disabled={!canMutate} press={()=>{setProduct(x);setReason('');}}/>)}
      {product && <View style={s.row}>
        <TextInput accessibilityLabel={e.reason} value={reason} onChangeText={setReason} maxLength={250}
          placeholder={e.reason} placeholderTextColor={style.muted} style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
        <Action title={product.available===1?e.close:e.reopen} style={style} disabled={!canMutate||!reason.trim()}
          press={()=>void submit(`/products/${product.id}/availability`,{stationId:station,available:product.available!==1,
            reason:reason.trim(),expectedCatalogVersion:state.value.catalogVersion})}/>
      </View>}
      {state.value.nextCursor!==null && <Action title={t.more} style={style}
        press={()=>change(()=>setCursor(state.value.nextCursor))}/>}
    </View>}
    {state?.kind==='detail' && <View style={s.section}>
      <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>#{state.value.ticketNo} · {state.value.position}</Text>
      <Text style={[s.copy,{color:style.ink}]}>{statusName(state.value.status,locale)} · {amount(state.value.itemSubtotalLak,locale)}</Text>
      {!!state.value.guestCount&&<Text style={{color:style.ink}}>{card.guests}: {state.value.guestCount}</Text>}
      {!!state.value.note&&<Text style={{color:style.ink}}>{o.note}: {state.value.note}</Text>}
      {['OPEN','BILL_REQUESTED'].includes(state.value.status) && <View style={s.row}>
        <Action title={o.move} press={()=>void submit(`/tickets/${state.value.id}/move`,{position:position.trim(),expectedVersion:state.value.version})}
          style={style} disabled={!canMutate || !position.trim()}/>
        {state.value.status==='OPEN' && <Action title={o.request} press={()=>void submit(`/tickets/${state.value.id}/request-bill`,{expectedVersion:state.value.version})}
          style={style} disabled={!canMutate}/>}
      </View>}
      {['OPEN','BILL_REQUESTED'].includes(state.value.status) && <OrderDraft key={`${state.value.id}:${confirmedRevision}`} ticket={state.value.id} api={api} loc={loc}
        locale={locale} style={style} enabled={orderEnabled&&!pendingOrders.some(x=>x.ticket===state.value.id)} online={savedAt===undefined} enqueue={enqueueOrder} open={open} userId={userId} onExpired={onExpired}/>}
      {['OPEN','BILL_REQUESTED'].includes(state.value.status) &&
        <Action title={e.merge} style={style} press={()=>setMerge(!merge)} selected={merge} disabled={!canMutate}/>}
      {merge && <MergePicker api={api} loc={loc} source={state.value} locale={locale} style={style} canMutate={canMutate} submit={submit}/>}
      {state.value.portions.map((x,index,rows)=><View key={x.unitId} style={s.section}>
        {x.batchId!==rows[index-1]?.batchId&&<Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>
          {k.batch} · {new Date(x.submittedAt).toLocaleTimeString(formats[locale],{hour:'2-digit',minute:'2-digit',second:'2-digit'})}
        </Text>}
        <Text style={[s.copy,{color:style.ink}]}>{x.name} #{x.ordinal} · {statusName(x.status,locale)} · {x.stationName}</Text>
        {x.status==='PENDING' && ['OPEN','BILL_REQUESTED'].includes(state.value.status) &&
          <Action title={e.void} style={style} selected={voiding===x.unitId} disabled={!canMutate}
            press={()=>{setVoiding(voiding===x.unitId?undefined:x.unitId);setReason('');}}/>}
        {voiding===x.unitId && x.status==='PENDING' && <View style={s.row}>
          <TextInput accessibilityLabel={e.reason} value={reason} onChangeText={setReason} maxLength={250}
            placeholder={e.reason} placeholderTextColor={style.muted} style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
          <Action title={e.confirmVoid} style={style} disabled={!canMutate||!reason.trim()}
            press={()=>void submit(`/order-items/${x.itemId}/void`,{units:[{id:x.unitId,expectedVersion:x.version}],reason:reason.trim()})}/>
        </View>}
      </View>)}
    </View>}
  </View>;
}
function MergePicker({api,loc,source,locale,style,canMutate,submit}:{
  api:Client;loc:string;source:Detail;locale:Language;style:Layout;canMutate:boolean;
  submit:Submit;
}){
  const t=labels[locale],e=extra[locale];
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  const [rows,setRows]=useState<Ticket[]>([]);
  const [cursor,setCursor]=useState<number|null>(null);
  const [target,select]=useState<Ticket>();
  const [loading,setLoading]=useState(false);
  const [searched,markSearched]=useState(false);
  const [error,setError]=useState<unknown>();
  const empty=searched&&cursor===null?emptyFeedback(locale,'merge',{count:rows.length,pending:loading,failed:error!==undefined}):undefined;
  async function load(append=false){
    setLoading(true);markSearched(true);setError(undefined);select(undefined);
    const value=append?search:query.trim();
    if(!append){setSearch(value);setRows([]);setCursor(null);}
    try{
      const response=await api.read<{tickets:Ticket[];nextCursor:number|null}>('/tickets','GET',{
        loc,query:{after:append?(cursor??undefined):undefined,limit:24,search:value||undefined},
      });
      const tickets=response.tickets.filter(x=>x.id!==source.id);
      setRows(old=>append?[...old,...tickets]:tickets);
      setCursor(response.nextCursor);
    }catch(err){setError(err);}
    finally{setLoading(false);}
  }
  return <View style={s.section}>
    <Text style={[s.copy,{color:style.ink}]}>{e.mergeInto}</Text>
    <View style={s.row}>
      <TextInput accessibilityLabel={e.search} value={query} onChangeText={setQuery} maxLength={80}
        placeholder={e.search} placeholderTextColor={style.muted} style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
      <Action title={e.search} style={style} press={()=>void load()} disabled={loading||!canMutate}/>
    </View>
    {loading && <BusyIndicator accessibilityLabel={t.wait} color={style.brand}/>}
    {error!==undefined && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{explain(error,t)}</Text>}
    {empty&&<Text style={[s.copy,{color:style.ink}]}>{empty}</Text>}
    {rows.map(x=><Action key={x.id} title={`#${x.ticketNo} · ${x.position}`} style={style}
      selected={target?.id===x.id} press={()=>select(x)} disabled={!canMutate||loading}/>)}
    {cursor!==null && <Action title={t.more} press={()=>void load(true)} style={style} disabled={loading||!canMutate}/>}
    {target && <Action title={`${e.confirmMerge}: #${source.ticketNo} → #${target.ticketNo}`} style={style} disabled={!canMutate||loading}
      press={()=>void submit('/tickets/merge',{sourceId:source.id,targetId:target.id,sourceVersion:source.version,targetVersion:target.version})}/>}
  </View>;
}
type CatalogPage=Catalog&{nextCursor:string|null};
function OrderDraft({ticket,api,loc,locale,style,enabled,online,enqueue,open,userId,onExpired}:{
  ticket:string;api:Client;loc:string;locale:Language;style:Layout;enabled:boolean;online:boolean;
  enqueue:Enqueue;open:Local;userId:string;onExpired:()=>void;
}){
  const o=operations[locale],t=labels[locale],e=extra[locale],l=localLabels[locale],card=ticketCardLabels[locale];
  const [catalog,setCatalog]=useState<CatalogPage>();
  const [fresh,setFresh]=useState<Map<string,Catalog['products'][number]>>(new Map());
  const [savedAt,setSavedAt]=useState<number>();
  const [draft,setDraft]=useState<DraftLine[]>([]);
  const latest=useRef<DraftLine[]>([]);
  const revision=useRef(0);
  const [loaded,setLoaded]=useState(false);
  const [saving,setSaving]=useState(false);
  const [saveFailed,setSaveFailed]=useState(false);
  const [searchText,setSearchText]=useState('');
  const [search,setSearch]=useState('');
  const [review,setReview]=useState(false);
  const [showDraft,setShowDraft]=useState(true);
  const [submitting,setSubmitting]=useState(false);
  const [submitted,setSubmitted]=useState<boolean>();
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<unknown>();
  const scope={userId,locationId:loc};
  useEffect(()=>{
    let active=true;
    open().then(db=>db.readDraft({userId,locationId:loc},ticket)).then(lines=>{
      if(active){latest.current=lines;setDraft(lines);setLoaded(true);}
    }).catch(err=>{if(active)setError(err);});
    return ()=>{active=false;};
  },[open,userId,loc,ticket]);

  function persist(lines:DraftLine[]){
    latest.current=lines;
    setDraft(lines);
    const id=++revision.current;
    setSaving(true);setSaveFailed(false);setReview(false);
    open().then(db=>db.writeDraft(scope,ticket,lines)).then(()=>{
      if(id===revision.current)setSaving(false);
    }).catch(()=>{
      if(id===revision.current){setSaving(false);setSaveFailed(true);}
    });
  }
  const qty=draft.reduce((n,x)=>n+x.quantity,0);
  const selected=draft.map(x=>({...x,product:fresh.get(x.product.id)??x.product}));
  const subtotal=selected.reduce((n,x)=>n+x.product.priceLak*x.quantity,0);
  async function load(append=false){
    setLoading(true);setError(undefined);setReview(false);
    const value=append?search:searchText.trim();
    const fetchPage=(after?:string)=>cachedRead(open,scope,JSON.stringify(['order-catalog-v2',value,after]),()=>
      api.read<CatalogPage>('/products','GET',{loc,userId,query:{limit:24,search:value||undefined,after}}));
    try{
      let result=await fetchPage(append?catalog?.nextCursor??undefined:undefined);
      if(append&&catalog&&catalog.catalogVersion!==result.value.catalogVersion) result=await fetchPage();
      const next=result.value,same=catalog?.catalogVersion===next.catalogVersion;
      setSavedAt(result.savedAt);
      setCatalog(append&&same&&catalog?{...next,products:[...new Map([...catalog.products,...next.products].map(p=>[p.id,p])).values()]}:next);
      setFresh(old=>new Map([...(same?old:[]),...next.products.map(p=>[p.id,p] as const)]));
      setSearch(value);
      setShowDraft(false);
    }catch(err){
      setFresh(new Map());setError(err);
      if(err instanceof Failure&&['UNAUTHENTICATED','FORBIDDEN'].includes(err.code))onExpired();
    }finally{setLoading(false);}
  }
  function step(product:DraftLine['product'],diff:number){
    const lines=latest.current;
    const item=lines.find(x=>x.product.id===product.id);
    if(diff>0&&(lines.reduce((n,x)=>n+x.quantity,0)>=30||(!item&&lines.length>=12)))return;
    const quantity=(item?.quantity??0)+diff;
    if(!item&&quantity<=0)return;
    persist(item?lines.flatMap(x=>x===item?(quantity>0?[{...x,quantity}]:[]):[x]):[...lines,{product,quantity,note:''}]);
  }
  const products=review||showDraft?selected.map(x=>x.product):catalog?.products??[];
  const empty=loaded&&!review&&catalog?emptyFeedback(locale,showDraft?'draft':'catalog',{
    count:products.length,pending:loading,failed:error!==undefined,filtered:!showDraft&&Boolean(search),
  }):undefined;
  const editable=enabled&&loaded&&!loading&&!submitting;
  const allowed=editable&&!saving&&!saveFailed&&qty>0
    &&selected.every(x=>fresh.get(x.product.id)?.available===1)&&Number.isSafeInteger(subtotal);
  return <View style={s.section}>
    <Action title={catalog?t.refresh:o.addOrder} style={style} press={()=>void load()} disabled={!editable}/>
    {loading && <BusyIndicator color={style.brand} accessibilityLabel={t.wait}/>}
    {error!==undefined && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{explain(error,t)}</Text>}
    {submitted===false && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{outboxLabels[locale].reject}</Text>}
    {savedAt!==undefined && <Text style={[s.copy,{color:style.ink}]}>{l.stale} · {new Date(savedAt).toLocaleString(formats[locale])}</Text>}
    {qty>0 && <Action title={`${l.draft} (${qty})`} style={style} selected={showDraft} press={()=>{setReview(false);setShowDraft(!showDraft);}}/>}
    {qty>0 && !allowed && <Text style={[s.copy,{color:style.ink}]}>{l.verify}</Text>}
    {saveFailed && <View style={s.row}>
      <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{l.unsaved}</Text>
      <Action title={l.save} style={style} press={()=>persist(latest.current)}/>
    </View>}
    {catalog && !review && <View style={s.row}>
      <TextInput accessibilityLabel={e.search} value={searchText} onChangeText={setSearchText} maxLength={80}
        placeholder={e.search} placeholderTextColor={style.muted} style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
      <Action title={e.search} style={style} press={()=>void load()} disabled={!editable}/>
    </View>}
    {empty&&<Text style={[s.copy,{color:style.ink}]}>{empty}</Text>}
    {products.map(p=>{
      const row=draft.find(x=>x.product.id===p.id);
      return <View key={p.id} style={s.section}>
        <Text style={[s.copy,{color:style.ink}]}>{p.name} · {amount(p.priceLak,locale)}{p.available!==1?` · ${o.sold}`:''}</Text>
        {(review||showDraft)&&p.available===1&&p.stationName!==undefined&&
          <Text style={{color:style.ink}}>{p.stationName?`${card.route}: ${p.stationName}`:card.noRoute}</Text>}
        {review?<Text style={[s.copy,{color:style.ink}]}>×{row?.quantity} {row?.note}</Text>:<View style={s.row}>
          <Action title={o.minus} style={style} press={()=>step(p,-1)} disabled={!editable||!row}/>
          <Text style={[s.copy,{color:style.ink}]}>{row?.quantity??0}</Text>
          <Action title={o.plus} style={style} press={()=>step(p,1)} disabled={!editable||p.available!==1||qty>=30||(!row&&draft.length>=12)}/>
        </View>}
        {!review && row && <TextInput accessibilityLabel={`${p.name}: ${o.note}`} value={row.note}
          editable={editable} onChangeText={note=>persist(latest.current.map(x=>x.product.id===p.id?{...x,note}:x))}
          maxLength={250} placeholder={o.note} placeholderTextColor={style.muted} style={[s.field,{color:style.ink,borderColor:style.brand}]}/>}
      </View>;
    })}
    {catalog?.nextCursor && !review && !showDraft && <Action title={t.more} style={style} press={()=>void load(true)} disabled={!editable}/>}
    {qty>0 && <Text style={[s.copy,{color:style.ink}]}>{o.total}: {amount(subtotal,locale)}</Text>}
    {catalog && !review && <Action title={o.review} style={style} press={()=>setReview(true)} disabled={!allowed}/>}
    {catalog && review && <View style={s.row}>
      <Action title={t.back} style={style} press={()=>setReview(false)} disabled={!enabled}/>
      <Action title={online&&savedAt===undefined?o.send:outboxLabels[locale].queueOffline} style={style} disabled={!allowed} press={()=>{setSubmitting(true);setSubmitted(undefined);
        void enqueue(ticket,{
          catalogVersion:catalog.catalogVersion,items:selected.map(({product,quantity,note})=>({productId:product.id,quantity,note})),
        }).then(ok=>{setSubmitted(ok);setReview(false);setFresh(new Map());}).finally(()=>setSubmitting(false));
      }}/>
    </View>}
  </View>;
}
const s=StyleSheet.create({
  outer:{paddingHorizontal:20,paddingTop:20,paddingBottom:28,gap:14},
  heading:{fontSize:34,fontWeight:'700'},subheading:{fontSize:21,fontWeight:'600'},
  copy:{fontSize:16},row:{flexDirection:'row',flexWrap:'wrap',gap:8},section:{gap:10},
  button:{borderWidth:1,borderRadius:16,minHeight:48,minWidth:64,paddingHorizontal:12,paddingVertical:10,justifyContent:'center',alignItems:'center'},
  panel:{borderRadius:18,padding:16,gap:10},field:{borderWidth:1,borderRadius:12,paddingHorizontal:12,minHeight:50,fontSize:17},
});
