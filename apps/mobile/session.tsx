import * as SecureStore from 'expo-secure-store';
import { useCallback,useEffect,useState } from 'react';
import { ActivityIndicator,Pressable,ScrollView,StyleSheet,Text,TextInput,View,useColorScheme } from 'react-native';
import { apiOrigin,createClient,Failure } from './api';
import type { Catalog,Client,Detail,Identity,Ticket,Unit } from './api';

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
const appOrigin=apiOrigin(process.env.EXPO_PUBLIC_KANGHAN_API_ORIGIN);
const client=appOrigin?createClient(appOrigin,SecureStore):null;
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
type Page={kind:'tickets';rows:Ticket[];next:number|null}|{kind:'catalog';rows:Catalog['products'];next:string|null}|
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
    {(pane!=='production'||station) && <Panels key={JSON.stringify([loc,pane,station])} api={api} loc={loc} pane={pane}
      station={station} locale={locale} style={style} onExpired={onExpired}/>}
  </View>;
}

function Panels({api,loc,pane,station,locale,style,onExpired}:{api:Client;loc:string;pane:Pane;station:string;locale:Language;style:Layout;onExpired:()=>void}){
  const t=labels[locale];
  const [ticket,setTicket]=useState<string>();
  const [state,stage]=useState<Page>();
  const [error,setError]=useState<unknown>();
  const [pending,setPending]=useState(true);
  const [reload,refresh]=useState(0);
  const [cursor,setCursor]=useState<string|number|null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the refresh counter forces a new request with the same scope
  useEffect(()=>{
    let active=true;
    const load=async():Promise<Page>=>{
      if(ticket) return {kind:'detail',value:await api.read<Detail>(`/tickets/${ticket}`,'GET',{loc})};
      const suffix=cursor===null?'':`?after=${encodeURIComponent(cursor)}`;
      if(pane==='tickets'){
        const page=await api.read<{tickets:Ticket[];nextCursor:number|null}>(`/tickets${suffix}`,'GET',{loc});
        return {kind:'tickets',rows:page.tickets,next:page.nextCursor};
      }
      if(pane==='catalog'){
        const page=await api.read<Catalog&{nextCursor:string|null}>(`/products${suffix}`,'GET',{loc});
        return {kind:'catalog',rows:page.products,next:page.nextCursor};
      }
      const page=await api.read<{units:Unit[];nextCursor:string|null}>(`/stations/${station}/tasks${suffix}`,'GET',{loc});
      return {kind:'production',rows:page.units,next:page.nextCursor};
    };
    load().then(x=>{if(active)stage(x);}).catch(e=>{
      if(!active)return;
      if(e instanceof Failure&&e.code==='UNAUTHENTICATED'){onExpired();return;}
      setError(e);
    }).finally(()=>{if(active)setPending(false);});
    return ()=>{active=false;};
  },[api,loc,pane,station,ticket,reload,cursor,onExpired]);
  function change(next:()=>void){setPending(true);stage(undefined);setError(undefined);next();}
  return <View style={[s.panel,{backgroundColor:style.panel}]}>
    <View style={s.row}>
      {ticket && <Action title={t.back} press={()=>change(()=>setTicket(undefined))} style={style}/>}
      <Action title={t.refresh} press={()=>change(()=>{setCursor(null);refresh(reload+1);})} style={style} disabled={pending}/>
    </View>
    {pending && <ActivityIndicator accessibilityLabel={t.wait} color={style.brand}/>}
    {error!==undefined && <Text accessibilityRole="alert" style={[s.copy,{color:style.ink}]}>{explain(error,t)}</Text>}
    {state && state.kind!=='detail' && !state.rows.length && <Text style={[s.copy,{color:style.ink}]}>{t.empty}</Text>}
    {state?.kind==='tickets' && state.rows.map(x=><Action key={x.id} title={`#${x.ticketNo} · ${x.position} · ${statusName(x.status,locale)}`}
      press={()=>change(()=>setTicket(x.id))} style={style}/>)}
    {state?.kind==='catalog' && state.rows.map(x=><Text key={x.id} style={[s.copy,{color:style.ink}]}>{x.name} · {amount(x.priceLak,locale)}</Text>)}
    {state?.kind==='production' && state.rows.map(x=><Text key={x.id} style={[s.copy,{color:style.ink}]}>
      {x.position} · {x.name} · {statusName(x.status,locale)}{x.note?` · ${x.note}`:''}</Text>)}
    {state && state.kind!=='detail' && state.next!==null &&
      <Action title={t.more} press={()=>change(()=>setCursor(state.next))} style={style}/>}
    {state?.kind==='detail' && <View style={s.section}>
      <Text accessibilityRole="header" style={[s.subheading,{color:style.ink}]}>#{state.value.ticketNo} · {state.value.position}</Text>
      <Text style={[s.copy,{color:style.ink}]}>{statusName(state.value.status,locale)} · {amount(state.value.itemSubtotalLak,locale)}</Text>
      {state.value.portions.map(x=><Text key={x.unitId} style={[s.copy,{color:style.ink}]}>{x.name} #{x.ordinal} · {statusName(x.status,locale)}</Text>)}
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
