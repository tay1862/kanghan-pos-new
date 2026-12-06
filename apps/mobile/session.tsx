import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { useCallback,useEffect,useState } from 'react';
import { ActivityIndicator,Pressable,ScrollView,StyleSheet,Text,TextInput,View,useColorScheme } from 'react-native';
import { apiOrigin,createClient,Failure } from './api';
import type { Catalog,Client,Detail,Identity,Ticket,Unit } from './api';
import { nativeQueue } from './native-queue';
import { useCommand } from './use-command';
import { useLocationUpdates } from './sync';

export type Language='lo'|'th'|'en';
const labels={
  lo:{username:'ຊື່ຜູ້ໃຊ້',password:'ລະຫັດຜ່ານ',signin:'ເຂົ້າລະບົບ',signout:'ອອກລະບົບ',retry:'ລອງອີກຄັ້ງ',
    bad:'ຊື່ຜູ້ໃຊ້ ຫຼືລະຫັດບໍ່ຖືກ',network:'ຕໍ່ເຊື່ອມບໍ່ໄດ້',denied:'ບັນຊີບໍ່ມີສິດ',unavailable:'ໃຊ້ງານບໍ່ໄດ້ຕອນນີ້',wait:'ລອງໃໝ່ໃນອີກບຶດໜຶ່ງ',expired:'ກະລຸນາເຂົ້າລະບົບໃໝ່',
    location:'ສາຂາ',tickets:'ບິນເປີດ',catalog:'ເມນູ',production:'ຄິວອາຫານ',empty:'ບໍ່ມີລາຍການ',back:'ກັບຄືນ',status:'ສະຖານະ',refresh:'ໂຫຼດໃໝ່',
    OWNER:'ເຈົ້າຂອງ',STAFF:'ພະນັກງານ',PRODUCTION:'ຈຸດຜະລິດ',more:'ສະແດງຕື່ມ',offlineLogout:'ອອກຈາກເຄື່ອງນີ້ແລ້ວ; ຍັງບໍ່ໄດ້ຢືນຢັນການປິດ session ຢູ່ server.'},
  th:{username:'ชื่อผู้ใช้',password:'รหัสผ่าน',signin:'เข้าสู่ระบบ',signout:'ออกจากระบบ',retry:'ลองอีกครั้ง',
    bad:'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',network:'เชื่อมต่อไม่ได้',denied:'บัญชีไม่มีสิทธิ์',unavailable:'ยังใช้งานไม่ได้',wait:'รอสักครู่แล้วลองอีกครั้ง',expired:'กรุณาเข้าสู่ระบบใหม่',
    location:'สาขา',tickets:'บิลเปิด',catalog:'เมนู',production:'คิวอาหาร',empty:'ไม่มีรายการ',back:'ย้อนกลับ',status:'สถานะ',refresh:'โหลดใหม่',
    OWNER:'เจ้าของ',STAFF:'พนักงาน',PRODUCTION:'จุดผลิต',more:'แสดงเพิ่ม',offlineLogout:'ออกจากเครื่องนี้แล้ว แต่ยังไม่ได้ยืนยันการปิดเซสชันที่เซิร์ฟเวอร์'},
  en:{username:'Username',password:'Password',signin:'Sign in',signout:'Sign out',retry:'Try again',
    bad:'Incorrect username or password',network:'Unable to connect',denied:'This account does not have access',unavailable:'Temporarily unavailable',wait:'Wait a moment and try again',expired:'Please sign in again',
    location:'Location',tickets:'Open tickets',catalog:'Catalog',production:'Production queue',empty:'No items',back:'Back',status:'Status',refresh:'Refresh',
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
  lo:{search:'ຄົ້ນຫາ',merge:'ລວມບິນ',mergeInto:'ເລືອກບິນປາຍທາງ',confirmMerge:'ຢືນຢັນລວມບິນ',void:'ຍົກເລີກສ່ວນນີ້',reason:'ເຫດຜົນ',confirmVoid:'ຢືນຢັນຍົກເລີກ',pick:'ເລືອກ',active:'ກຳລັງເຮັດ',history:'ຍົກເລີກແລ້ວ',sent:'ສົ່ງຄົວເວລາ',sync:'ມີຂໍ້ມູນໃໝ່. ກົດໂຫຼດໃໝ່ເມື່ອພ້ອມ.',availability:'ເມນູໝົດ',reopen:'ເປີດຂາຍ',close:'ໝາຍວ່າໝົດ',cartReset:'ເມນູປ່ຽນ. ໄດ້ລຶບກະຕ່າຮ່າງ ກະລຸນາເລືອກໃໝ່.'},
  th:{search:'ค้นหา',merge:'รวมบิล',mergeInto:'เลือกบิลปลายทาง',confirmMerge:'ยืนยันรวมบิล',void:'ยกเลิกจานนี้',reason:'เหตุผล',confirmVoid:'ยืนยันยกเลิก',pick:'เลือก',active:'กำลังทำ',history:'ยกเลิกแล้ว',sent:'ส่งครัวเมื่อ',sync:'มีข้อมูลใหม่ โหลดใหม่เมื่อพร้อม',availability:'เมนูหมด',reopen:'เปิดขาย',close:'ทำเครื่องหมายว่าหมด',cartReset:'เมนูเปลี่ยนแล้ว ล้างตะกร้าร่างแล้ว กรุณาเลือกใหม่'},
  en:{search:'Search',merge:'Merge tickets',mergeInto:'Choose the destination ticket',confirmMerge:'Confirm merge',void:'Void this portion',reason:'Reason',confirmVoid:'Confirm void',pick:'Select',active:'In progress',history:'Cancelled',sent:'Sent to production at',sync:'New updates. Refresh when ready.',availability:'Menu availability',reopen:'Make available',close:'Mark sold out',cartReset:'The menu changed. The draft cart was cleared; choose items again.'},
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
type Pane='tickets'|'catalog'|'production';
type AvailabilityProduct={id:string;name:string;available:number};
type Page={kind:'availability';value:{catalogVersion:number;products:AvailabilityProduct[];nextCursor:string|null}}|{kind:'tickets';rows:Ticket[];next:number|null}|{kind:'catalog';rows:Catalog['products'];next:string|null}|
  {kind:'production';rows:Unit[];next:string|null}|{kind:'detail';value:Detail};
type Layout={ink:string;panel:string;brand:string};
function Action({title,press,style,disabled=false,selected=false}:{title:string;press:()=>void;style:Layout;disabled?:boolean;selected?:boolean}){
  return <Pressable accessibilityRole="button" accessibilityState={{disabled,selected}} disabled={disabled} onPress={press}
    style={[s.button,{borderColor:style.brand,backgroundColor:selected?style.brand:style.panel,opacity:disabled?0.55:1}]}>
    <Text style={{color:selected?'white':style.ink,fontWeight:'600'}}>{title}</Text>
  </Pressable>;
}

export function SessionScreen({locale,setLocale}:{locale:Language;setLocale:(x:Language)=>void}){
  const dark=useColorScheme()==='dark';
  const style={ink:dark?'#f3f4f3':'#18241b',panel:dark?'#202823':'#fff',brand:dark?'#15764b':'#146649'};
  const t=labels[locale];
  const [me,setMe]=useState<Identity|null>(null);
  const [restoring,restoreState]=useState<'loading'|'done'|'failed'>('loading');
  const [attempt,tryAgain]=useState(0);
  const [username,setUsername]=useState('');
  const [password,setPassword]=useState('');
  const [error,setError]=useState<unknown>();
  const [notice,setNotice]=useState(false);
  const [busy,setBusy]=useState(false);
  const onExpired=useCallback(()=>{setMe(null);setError(new Failure('UNAUTHENTICATED'));},[]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the attempt counter explicitly retries restoring the stored session
  useEffect(()=>{
    if(!client) return;
    let current=true;
    client.restore().then(async result=>{
      if(!current)return;
      if(result && !result.roles.length){await client?.logout();throw new Failure('FORBIDDEN');}
      if(current){setMe(result);restoreState('done');}
    }).catch(e=>{
      if(!current)return;
      restoreState(e instanceof Failure && ['UNAUTHENTICATED','FORBIDDEN'].includes(e.code)?'done':'failed');
      setError(e);
    });
    return ()=>{current=false;};
  },[attempt]);
  async function signIn(){
    if(!client || !username.trim() || !password || busy) return;
    setBusy(true);setError(undefined);setNotice(false);
    const value=password;
    setPassword('');
    try{setMe(await client.login(username,value));setUsername('');}
    catch(e){setError(e);}
    finally{setBusy(false);}
  }
  async function signOut(){
    if(!client||busy)return;
    setBusy(true);
    try{setNotice(!await client.logout());setMe(null);setError(undefined);}
    catch(e){setError(e);}
    finally{setBusy(false);}
  }
  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={{backgroundColor:dark?'#111713':'#edf5ee'}} contentContainerStyle={s.outer}>
      <Text accessibilityRole="header" style={[s.heading,{color:style.ink}]}>Kanghan POS</Text>
      <View style={s.row}>
        {([['lo','ລາວ'],['th','ไทย'],['en','English']] as const).map(([code,title])=>
          <Action key={code} title={title} press={()=>setLocale(code)} style={style} selected={locale===code}/>)}
      </View>
      {restoring==='loading' && <ActivityIndicator accessibilityLabel={t.wait} color={style.brand}/>}
      {restoring==='failed' && <Action title={t.retry} press={()=>{setError(undefined);restoreState('loading');tryAgain(attempt+1);}} style={style}/>}
      {restoring==='done' && !me &&
        <View style={[s.panel,{backgroundColor:style.panel}]}>
          <TextInput accessibilityLabel={t.username} autoCapitalize="none" autoCorrect={false} autoComplete="username" value={username}
            onChangeText={setUsername} placeholder={t.username} placeholderTextColor="#738078" style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
          <TextInput accessibilityLabel={t.password} secureTextEntry autoCapitalize="none" autoComplete="current-password" value={password}
            onChangeText={setPassword} placeholder={t.password} placeholderTextColor="#738078" maxLength={128}
            style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
          <Action title={t.signin} press={()=>void signIn()} disabled={busy||!username.trim()||!password} style={style}/>
        </View>
      }
      {me && client &&
        <View style={s.section}>
          <Action title={t.signout} press={()=>void signOut()} disabled={busy} style={style}/>
          <Workspace key={me.userId} api={client} me={me} locale={locale} style={style}
            onExpired={onExpired}/>
        </View>
      }
      {(error!==undefined || notice) &&
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>
          {error!==undefined?explain(error,t):t.offlineLogout}
        </Text>
      }
    </ScrollView>
  );
}
function Workspace({api,me,locale,style,onExpired}:{api:Client;me:Identity;locale:Language;style:Layout;onExpired:()=>void}){
  const t=labels[locale];
  const locations=[...new Map(me.roles.map(r=>[r.locationId,r.locationName])).entries()];
  const [loc,setLoc]=useState(locations[0]?.[0]??'');
  const roles=me.roles.filter(r=>r.locationId===loc).map(r=>r.role);
  const stations=me.stations.filter(x=>x.locationId===loc);
  const [pane,setPane]=useState<Pane>(()=>me.roles.some(x=>x.locationId===loc && ['STAFF','OWNER'].includes(x.role))?'tickets':'production');
  const [station,setStation]=useState(stations[0]?.stationId??'');
  const ordering=roles.includes('OWNER')||roles.includes('STAFF');
  return <View style={s.section}>
    <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>{t.location}</Text>
    <View style={s.row}>{locations.map(([id,name])=><Action key={id} title={name} style={style} selected={id===loc}
      press={()=>{setLoc(id);setStation(me.stations.find(x=>x.locationId===id)?.stationId??'');setPane(me.roles.some(x=>x.locationId===id&&x.role!=='PRODUCTION')?'tickets':'production');}}/>)}</View>
    <Text style={[s.copy,{color:style.ink}]}>{roles.map(x=>t[x]).join(' · ')}</Text>
    <View style={s.row}>
      {ordering && (['tickets','catalog'] as const).map(x=><Action key={x} title={t[x]} press={()=>setPane(x)} style={style} selected={pane===x}/>)}
      {stations.length>0 && <Action title={t.production} press={()=>setPane('production')} style={style} selected={pane==='production'}/>}
    </View>
    {pane==='production' && <View style={s.row}>{stations.map(x=><Action key={x.stationId} title={x.stationName}
      press={()=>setStation(x.stationId)} style={style} selected={station===x.stationId}/>)}</View>}
    {openQueue && <OperationPanels key={JSON.stringify([me.userId,loc])} api={api} userId={me.userId} loc={loc} pane={pane}
      station={station} locale={locale} style={style} onExpired={onExpired}/>}
  </View>;
}

function OperationPanels({api,userId,loc,pane,station,locale,style,onExpired}:{api:Client;userId:string;loc:string;pane:Pane;station:string;locale:Language;style:Layout;onExpired:()=>void}){
  if(!openQueue)return null;
  return <ConnectedPanel api={api} queue={openQueue} userId={userId} loc={loc} pane={pane} station={station} locale={locale} style={style} onExpired={onExpired}/>;
}

function ConnectedPanel({api,queue,userId,loc,pane,station,locale,style,onExpired}:{api:Client;queue:ReturnType<typeof nativeQueue>;userId:string;loc:string;pane:Pane;station:string;locale:Language;style:Layout;onExpired:()=>void}){
  const tx=useCommand(api,queue,userId,loc);
  const updates=useLocationUpdates(api,queue,userId,loc,onExpired);
  const [showInbox,setShowInbox]=useState(false);
  const [position,setPosition]=useState('');
  const [generation,setGeneration]=useState(0);
  const [duplicatePosition,setDuplicatePosition]=useState<string>();
  const t=labels[locale],o=operations[locale],e=extra[locale];
  const submit=async (route?:string,body?:Record<string,unknown>)=>{
    const out=await tx.submit(route,body);
    if(out?.state==='committed'){setPosition('');setDuplicatePosition(undefined);setGeneration(n=>n+1);}
    if(out?.state==='blocked' && out.code==='DUPLICATE_POSITION' && typeof body?.position==='string') setDuplicatePosition(body.position);
    if(out?.state==='quarantined' && out.code==='UNAUTHENTICATED')onExpired();
  };
  const canMutate=tx.loaded&&!tx.busy&&!tx.job;
  const code=tx.result?.state==='blocked'?tx.result.code:undefined;
  const duplicate=code==='DUPLICATE_POSITION' && duplicatePosition===position.trim();
  const message=tx.job?o.recovery:tx.result?.state==='committed'?o.committed:duplicate?o.duplicate:
    code==='DAY_CLOSED'?o.closed:code && ['PRICE_CHANGED','PRODUCT_UNAVAILABLE','ROUTE_UNAVAILABLE'].includes(code)?o.updated:(code?.endsWith('CONFLICT')||code==='REFRESH_REQUIRED')?o.conflict:code?explain(new Failure(code),t):null;
  return <View style={s.section}>
    <Action title={inboxLabels[locale].title} style={style} selected={showInbox} press={()=>setShowInbox(x=>!x)}/>
    {showInbox && <Inbox api={api} userId={userId} loc={loc} locale={locale} style={style} revision={updates.revision} onExpired={onExpired}/>}
    <View style={showInbox?{display:'none'}:s.section}>
    {pane==='tickets' && <View style={[s.panel,{backgroundColor:style.panel}]}>
      <TextInput accessibilityLabel={o.position} value={position} onChangeText={value=>{setPosition(value);setDuplicatePosition(undefined);}} placeholder={o.position}
        placeholderTextColor="#738078" maxLength={80} editable={canMutate}
        style={[s.field,{color:style.ink,borderColor:style.brand}]}/>
      <Action title={o.create} style={style} disabled={!position.trim()||!canMutate}
        press={()=>void submit('/tickets',{clientTicketId:randomUUID(),position:position.trim()})}/>
      {duplicate && <Action title={o.confirm} style={style} disabled={!position.trim()||!canMutate}
        press={()=>void submit('/tickets',{clientTicketId:randomUUID(),position:position.trim(),confirmDuplicate:true})}/>}
    </View>}
    {updates.updated && <Text accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>{e.sync}</Text>}
    {message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[s.copy,{color:style.ink}]}>{message}</Text>}
    {tx.job && <Action title={o.recover} style={style} disabled={!tx.loaded||tx.busy} press={()=>void submit()}/>}
    {(pane!=='production'||station) && <Panels key={JSON.stringify([pane,station,generation])} api={api} loc={loc} pane={pane} station={station}
      locale={locale} style={style} onExpired={onExpired} canMutate={canMutate} position={position} submit={submit} onRefresh={updates.acknowledge}/>}
    </View>
  </View>;
}
const inboxLabels={
  lo:{title:'ແຈ້ງເຕືອນ',unread:'ຍັງບໍ່ອ່ານ',read:'ອ່ານແລ້ວ',mark:'ໝາຍວ່າອ່ານແລ້ວ',order:'ອໍເດີໃໝ່'},
  th:{title:'การแจ้งเตือน',unread:'ยังไม่ได้อ่าน',read:'อ่านแล้ว',mark:'ทำเครื่องหมายว่าอ่านแล้ว',order:'ออเดอร์ใหม่'},
  en:{title:'Notifications',unread:'Unread',read:'Read',mark:'Mark as read',order:'New production order'},
};
type Notice={id:string;type:'production.ready'|'ticket.bill_requested'|'order.submitted';occurredAt:string;readAt:string|null};
type InboxPage={notifications:Notice[];unreadCount:number;nextCursor:number|null};
function Inbox({api,userId,loc,locale,style,revision,onExpired}:{
  api:Client;userId:string;loc:string;locale:Language;style:Layout;revision:number;onExpired:()=>void;
}){
  const t=labels[locale],o=operations[locale],n=inboxLabels[locale];
  const [page,setPage]=useState<InboxPage>();
  const [before,setBefore]=useState<number>();
  const [manual,refresh]=useState(0);
  const [pending,setPending]=useState(true);
  const [error,setError]=useState<unknown>();
  const [marking,setMarking]=useState<string>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision and manual refresh invalidate this server page
  useEffect(()=>{
    let active=true;
    setPending(true);setError(undefined);
    api.read<InboxPage>('/notifications','GET',{loc,userId,query:{before}}).then(value=>{
      if(active)setPage(value);
    }).catch(e=>{
      if(!active)return;
      setPage(undefined);setError(e);
      if(e instanceof Failure&&e.code==='UNAUTHENTICATED')onExpired();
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
      if(e instanceof Failure&&e.code==='UNAUTHENTICATED')onExpired();
      if(e instanceof Failure&&['FORBIDDEN','NOT_FOUND','SCOPE_CHANGED'].includes(e.code))setPage(undefined);
    }finally{setMarking(undefined);}
  }
  return <View style={[s.panel,{backgroundColor:style.panel}]}>
    <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>{n.title}</Text>
    <Action title={t.refresh} style={style} disabled={pending||Boolean(marking)} press={()=>{setBefore(undefined);refresh(x=>x+1);}}/>
    {error!==undefined && <Text accessibilityRole="alert" style={{color:style.ink}}>{explain(error,t)}</Text>}
    {pending && <ActivityIndicator accessibilityLabel={t.wait} color={style.brand}/>}
    {!pending && page && <>
      <Text accessibilityLiveRegion="polite" style={{color:style.ink}}>{n.unread}: {page.unreadCount}</Text>
      {page.notifications.length===0 && <Text style={{color:style.ink}}>{t.empty}</Text>}
      {page.notifications.map(item=><View key={item.id} style={s.section}>
        <Text style={[s.copy,{color:style.ink}]}>{item.type==='production.ready'?o.ready:item.type==='ticket.bill_requested'?o.request:n.order} · {item.readAt?n.read:n.unread}</Text>
        <Text style={{color:style.ink}}>{new Date(item.occurredAt).toLocaleString(locale)}</Text>
        {!item.readAt && <Action title={n.mark} style={style} disabled={Boolean(marking)} press={()=>void mark(item.id)}/>}
      </View>)}
      {page.nextCursor!==null && <Action title={t.more} style={style} disabled={Boolean(marking)} press={()=>setBefore(page.nextCursor??undefined)}/>}
    </>}
  </View>;
}
function Panels({api,loc,pane,station,locale,style,onExpired,canMutate,position,submit,onRefresh}:{
  api:Client;loc:string;pane:Pane;station:string;locale:Language;style:Layout;onExpired:()=>void;
  canMutate:boolean;position:string;onRefresh:()=>void;submit:(route:string,body:Record<string,unknown>)=>Promise<void>;
}){
  const t=labels[locale],o=operations[locale],e=extra[locale];
  const [ticket,setTicket]=useState<string>();
  const [state,stage]=useState<Page>();
  const [error,setError]=useState<unknown>();
  const [pending,setPending]=useState(true);
  const [reload,refresh]=useState(0);
  const [cursor,setCursor]=useState<string|number|null>(null);
  const [searchText,setSearchText]=useState('');
  const [search,setSearch]=useState('');
  const [filter,setFilter]=useState<string>();
  const [selection,selectUnit]=useState<Unit[]>([]);
  const [merge,setMerge]=useState(false);
  const [voiding,setVoiding]=useState<string>();
  const [reason,setReason]=useState('');
  const [product,setProduct]=useState<AvailabilityProduct>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the refresh counter forces a new request with the same scope
  useEffect(()=>{
    let active=true;
    const load=async():Promise<Page>=>{
      if(ticket) return {kind:'detail',value:await api.read<Detail>(`/tickets/${ticket}`,'GET',{loc})};
      const query={after:cursor??undefined,search:search||undefined,limit:24};
      if(pane==='tickets'){
        const page=await api.read<{tickets:Ticket[];nextCursor:number|null}>('/tickets','GET',{loc,query});
        return {kind:'tickets',rows:page.tickets,next:page.nextCursor};
      }
      if(pane==='catalog'){
        const page=await api.read<Catalog&{nextCursor:string|null}>('/products','GET',{loc,query});
        return {kind:'catalog',rows:page.products,next:page.nextCursor};
      }
      if(filter==='AVAILABILITY') return {kind:'availability',value:await api.read<{
        catalogVersion:number;products:AvailabilityProduct[];nextCursor:string|null
      }>(`/stations/${station}/availability`,'GET',{loc,query:{after:cursor??undefined}})};
      const page=await api.read<{units:Unit[];nextCursor:string|null}>(`/stations/${station}/tasks`,'GET',{loc,query:{after:cursor??undefined,status:filter}});
      return {kind:'production',rows:page.units,next:page.nextCursor};
    };
    load().then(x=>{if(active)stage(x);}).catch(e=>{
      if(!active)return;
      if(e instanceof Failure&&e.code==='UNAUTHENTICATED'){onExpired();return;}
      setError(e);
    }).finally(()=>{if(active)setPending(false);});
    return ()=>{active=false;};
  },[api,loc,pane,station,ticket,reload,cursor,search,filter,onExpired]);
  function change(next:()=>void){setPending(true);stage(undefined);setError(undefined);selectUnit([]);setProduct(undefined);setReason('');next();}
  function choose(x:Unit){
    selectUnit(old=>old.some(u=>u.id===x.id)?old.filter(u=>u.id!==x.id):
      old.length<25 && (!old.length||(old[0].status===x.status&&old[0].ticketId===x.ticketId))?[...old,x]:old);
  }
  const bulkAction=selection[0]?.status==='PENDING'?'START':'READY';
  return <View style={[s.panel,{backgroundColor:style.panel}]}>
    <View style={s.row}>
      {ticket && <Action title={t.back} press={()=>change(()=>setTicket(undefined))} style={style}/>}
      <Action title={t.refresh} press={()=>change(()=>{setCursor(null);refresh(reload+1);onRefresh();})} style={style} disabled={pending}/>
    </View>
    {!ticket && pane!=='production' && <View style={s.row}>
      <TextInput accessibilityLabel={e.search} value={searchText} onChangeText={setSearchText} maxLength={80}
        placeholder={e.search} placeholderTextColor="#738078" style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
      <Action title={e.search} style={style} disabled={pending}
        press={()=>change(()=>{setCursor(null);setSearch(searchText.trim());refresh(reload+1);})}/>
    </View>}
    {pane==='production' && <View style={s.row}>
      {[[undefined,e.active],['READY',o.ready],['CANCELLED',e.history],['AVAILABILITY',e.availability]].map(([key,label])=>
        <Action key={label} title={label as string} style={style} selected={key===filter} disabled={pending||key===filter}
          press={()=>change(()=>{setFilter(key);setCursor(null);})}/>)}
    </View>}
    {selection.length>1 && <Action title={`${bulkAction==='START'?o.start:o.ready} ×${selection.length}`} style={style} disabled={!canMutate}
      press={()=>void submit('/production/units/bulk',{action:bulkAction,units:selection.map(u=>({id:u.id,expectedVersion:u.version}))})}/>}
    {pending && <ActivityIndicator accessibilityLabel={t.wait} color={style.brand}/>}
    {error!==undefined && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{explain(error,t)}</Text>}
    {state && state.kind!=='detail' && state.kind!=='availability' && !state.rows.length && <Text style={[s.copy,{color:style.ink}]}>{t.empty}</Text>}
    {state?.kind==='tickets' && state.rows.map(x=><Action key={x.id} title={`#${x.ticketNo} · ${x.position} · ${statusName(x.status,locale)}`}
      press={()=>change(()=>{setMerge(false);setVoiding(undefined);setReason('');setTicket(x.id);})} style={style}/>)}
    {state?.kind==='catalog' && state.rows.map(x=><Text key={x.id} style={[s.copy,{color:style.ink}]}>{x.name} · {amount(x.priceLak,locale)}</Text>)}
    {state?.kind==='production' && state.rows.map(x=><View key={x.id} style={s.row}>
      <Text style={[s.copy,{color:style.ink}]}>{x.position} · {x.name} · {statusName(x.status,locale)}{x.note?` · ${x.note}`:''}</Text>
      <Text style={[s.copy,{color:style.ink}]}>{e.sent} {new Date(x.submittedAt).toLocaleTimeString(formats[locale],{hour:'2-digit',minute:'2-digit'})}</Text>
      {['PENDING','PREPARING'].includes(x.status) && <>
        <Action title={x.status==='PENDING'?o.start:o.ready}
          press={()=>void submit(`/production/units/${x.id}/${x.status==='PENDING'?'start':'ready'}`,{expectedVersion:x.version})}
          style={style} disabled={!canMutate}/>
        <Action title={e.pick} press={()=>choose(x)} selected={selection.some(u=>u.id===x.id)} style={style}
          disabled={!canMutate || (!!selection.length && (selection[0].status!==x.status||selection[0].ticketId!==x.ticketId))}/>
      </>}
      </View>)}
    {state && state.kind!=='detail' && state.kind!=='availability' && state.next!==null &&
      <Action title={t.more} press={()=>change(()=>setCursor(state.next))} style={style}/>}
    {state?.kind==='availability' && <View style={s.section}>
      {!state.value.products.length && <Text style={[s.copy,{color:style.ink}]}>{t.empty}</Text>}
      {state.value.products.map(x=><Action key={x.id} title={`${x.name}${x.available===1?'':` · ${o.sold}`}`} style={style}
        selected={product?.id===x.id} disabled={!canMutate} press={()=>{setProduct(x);setReason('');}}/>)}
      {product && <View style={s.row}>
        <TextInput accessibilityLabel={e.reason} value={reason} onChangeText={setReason} maxLength={250}
          placeholder={e.reason} placeholderTextColor="#738078" style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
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
      {['OPEN','BILL_REQUESTED'].includes(state.value.status) && <View style={s.row}>
        <Action title={o.move} press={()=>void submit(`/tickets/${state.value.id}/move`,{position:position.trim(),expectedVersion:state.value.version})}
          style={style} disabled={!canMutate || !position.trim()}/>
        {state.value.status==='OPEN' && <Action title={o.request} press={()=>void submit(`/tickets/${state.value.id}/request-bill`,{expectedVersion:state.value.version})}
          style={style} disabled={!canMutate}/>}
      </View>}
      {['OPEN','BILL_REQUESTED'].includes(state.value.status) && <OrderDraft ticket={state.value.id} api={api} loc={loc}
        locale={locale} style={style} enabled={canMutate} submit={submit}/>}
      {['OPEN','BILL_REQUESTED'].includes(state.value.status) &&
        <Action title={e.merge} style={style} press={()=>setMerge(!merge)} selected={merge} disabled={!canMutate}/>}
      {merge && <MergePicker api={api} loc={loc} source={state.value} locale={locale} style={style} canMutate={canMutate} submit={submit}/>}
      {state.value.portions.map(x=><View key={x.unitId} style={s.section}>
        <Text style={[s.copy,{color:style.ink}]}>{x.name} #{x.ordinal} · {statusName(x.status,locale)}</Text>
        {x.status==='PENDING' && ['OPEN','BILL_REQUESTED'].includes(state.value.status) &&
          <Action title={e.void} style={style} selected={voiding===x.unitId} disabled={!canMutate}
            press={()=>{setVoiding(voiding===x.unitId?undefined:x.unitId);setReason('');}}/>}
        {voiding===x.unitId && x.status==='PENDING' && <View style={s.row}>
          <TextInput accessibilityLabel={e.reason} value={reason} onChangeText={setReason} maxLength={250}
            placeholder={e.reason} placeholderTextColor="#738078" style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
          <Action title={e.confirmVoid} style={style} disabled={!canMutate||!reason.trim()}
            press={()=>void submit(`/order-items/${x.itemId}/void`,{units:[{id:x.unitId,expectedVersion:x.version}],reason:reason.trim()})}/>
        </View>}
      </View>)}
    </View>}
  </View>;
}
function MergePicker({api,loc,source,locale,style,canMutate,submit}:{
  api:Client;loc:string;source:Detail;locale:Language;style:Layout;canMutate:boolean;
  submit:(route:string,body:Record<string,unknown>)=>Promise<void>;
}){
  const t=labels[locale],e=extra[locale];
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  const [rows,setRows]=useState<Ticket[]>([]);
  const [cursor,setCursor]=useState<number|null>(null);
  const [target,select]=useState<Ticket>();
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<unknown>();
  async function load(append=false){
    setLoading(true);setError(undefined);select(undefined);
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
        placeholder={e.search} placeholderTextColor="#738078" style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
      <Action title={e.search} style={style} press={()=>void load()} disabled={loading||!canMutate}/>
    </View>
    {loading && <ActivityIndicator accessibilityLabel={t.wait} color={style.brand}/>}
    {error!==undefined && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{explain(error,t)}</Text>}
    {rows.map(x=><Action key={x.id} title={`#${x.ticketNo} · ${x.position}`} style={style}
      selected={target?.id===x.id} press={()=>select(x)} disabled={!canMutate||loading}/>)}
    {cursor!==null && <Action title={t.more} press={()=>void load(true)} style={style} disabled={loading||!canMutate}/>}
    {target && <Action title={`${e.confirmMerge}: #${source.ticketNo} → #${target.ticketNo}`} style={style} disabled={!canMutate||loading}
      press={()=>void submit('/tickets/merge',{sourceId:source.id,targetId:target.id,sourceVersion:source.version,targetVersion:target.version})}/>}
  </View>;
}
function OrderDraft({ticket,api,loc,locale,style,enabled,submit}:{
  ticket:string;api:Client;loc:string;locale:Language;style:Layout;enabled:boolean;
  submit:(route:string,body:Record<string,unknown>)=>Promise<void>;
}){
  const o=operations[locale],t=labels[locale],e=extra[locale];
  const [catalog,setCatalog]=useState<Catalog&{nextCursor?:string|null}>();
  const [draft,setDraft]=useState<Record<string,{quantity:number;note:string}>>({});
  const [seen,setSeen]=useState<Catalog['products']>([]);
  const [searchText,setSearchText]=useState('');
  const [search,setSearch]=useState('');
  const [reset,setReset]=useState(false);
  const [review,setReview]=useState(false);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState<unknown>();
  const selected=seen.filter(p=>draft[p.id]?.quantity>0);
  const qty=selected.reduce((n,p)=>n+draft[p.id].quantity,0);
  const subtotal=selected.reduce((n,p)=>n+draft[p.id].quantity*p.priceLak,0);
  async function load(append=false){
    setLoading(true);setError(undefined);setReview(false);setReset(false);
    const value=append?search:searchText.trim();
    try{
      const next=await api.read<Catalog&{nextCursor:string|null}>('/products','GET',{
        loc,query:{limit:24,search:value||undefined,after:append?(catalog?.nextCursor??undefined):undefined},
      });
      if(catalog && next.catalogVersion!==catalog.catalogVersion){
        const clean=append?await api.read<Catalog&{nextCursor:string|null}>('/products','GET',{loc,query:{limit:24,search:value||undefined}}):next;
        setReset(qty>0);setDraft({});setSeen(clean.products);setCatalog(clean);
      }else{
        setCatalog(append && catalog?{...next,products:[...new Map([...catalog.products,...next.products].map(p=>[p.id,p])).values()]}:next);
        setSeen(old=>[...new Map([...old,...next.products].map(p=>[p.id,p])).values()]);
      }
      setSearch(value);
    }catch(err){setError(err);}
    finally{setLoading(false);}
  }
  function step(id:string,diff:number){
    setDraft(old=>{
      const entry=old[id]??{quantity:0,note:''};
      const next=Math.max(0,entry.quantity+diff);
      if(diff>0&&(qty>=30||(!entry.quantity&&selected.length>=12)))return old;
      return {...old,[id]:{...entry,quantity:next}};
    });
  }
  const products=review?selected:catalog?.products??[];
  const allowed=enabled && !loading && qty>0 && selected.every(x=>x.available===1) && Number.isSafeInteger(subtotal);
  return <View style={s.section}>
    <Action title={catalog?t.refresh:o.addOrder} style={style} press={()=>void load()} disabled={!enabled||loading}/>
    {loading && <ActivityIndicator color={style.brand} accessibilityLabel={t.wait}/>}
    {error!==undefined && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{explain(error,t)}</Text>}
    {reset && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{e.cartReset}</Text>}
    {catalog && !review && <View style={s.row}>
      <TextInput accessibilityLabel={e.search} value={searchText} onChangeText={setSearchText} maxLength={80}
        placeholder={e.search} placeholderTextColor="#738078" style={[s.field,{color:style.ink,borderColor:style.brand,flex:1}]}/>
      <Action title={e.search} style={style} press={()=>void load()} disabled={!enabled||loading}/>
    </View>}
    {products.map(p=><View key={p.id} style={s.section}>
      <Text style={[s.copy,{color:style.ink}]}>{p.name} · {amount(p.priceLak,locale)}{p.available!==1?` · ${o.sold}`:''}</Text>
      {review?<Text style={[s.copy,{color:style.ink}]}>×{draft[p.id].quantity} {draft[p.id].note}</Text>:<View style={s.row}>
        <Action title={o.minus} style={style} press={()=>step(p.id,-1)} disabled={!enabled||!draft[p.id]?.quantity}/>
        <Text style={[s.copy,{color:style.ink}]}>{draft[p.id]?.quantity??0}</Text>
        <Action title={o.plus} style={style} press={()=>step(p.id,1)} disabled={!enabled||p.available!==1||qty>=30||(!draft[p.id]?.quantity&&selected.length>=12)}/>
      </View>}
      {!review && draft[p.id]?.quantity>0 && <TextInput accessibilityLabel={`${p.name}: ${o.note}`} value={draft[p.id].note}
        editable={enabled} onChangeText={note=>setDraft(old=>({...old,[p.id]:{...old[p.id],note}}))}
        maxLength={250} placeholder={o.note} placeholderTextColor="#738078" style={[s.field,{color:style.ink,borderColor:style.brand}]}/>}
    </View>)}
    {catalog?.nextCursor && !review && <Action title={t.more} style={style} press={()=>void load(true)} disabled={!enabled||loading}/>}
    {catalog && qty>0 && <Text style={[s.copy,{color:style.ink}]}>{o.total}: {amount(subtotal,locale)}</Text>}
    {catalog && !review && <Action title={o.review} style={style} press={()=>setReview(true)} disabled={!allowed}/>}
    {catalog && review && <View style={s.row}>
      <Action title={t.back} style={style} press={()=>setReview(false)} disabled={!enabled}/>
      <Action title={o.send} style={style} disabled={!allowed} press={()=>void submit(`/tickets/${ticket}/orders`,{
        catalogVersion:catalog.catalogVersion,items:selected.map(p=>({productId:p.id,...draft[p.id]})),
      })}/>
    </View>}
  </View>;
}
const s=StyleSheet.create({
  outer:{paddingHorizontal:20,paddingTop:72,paddingBottom:28,gap:14},
  heading:{fontSize:34,fontWeight:'700'},subheading:{fontSize:21,fontWeight:'600'},
  copy:{fontSize:16},row:{flexDirection:'row',flexWrap:'wrap',gap:8},section:{gap:10},
  button:{borderWidth:1,borderRadius:16,minHeight:48,minWidth:64,paddingHorizontal:12,paddingVertical:10,justifyContent:'center',alignItems:'center'},
  panel:{borderRadius:18,padding:16,gap:10},field:{borderWidth:1,borderRadius:12,paddingHorizontal:12,minHeight:50,fontSize:17},
});
