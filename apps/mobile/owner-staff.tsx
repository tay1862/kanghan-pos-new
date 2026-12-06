import { useEffect,useRef,useState } from 'react';
import { AppState,StyleSheet,View } from 'react-native';
import { Text,TextInput } from './native-typography';
import { BusyIndicator } from './busy-indicator';
import { randomUUID } from 'expo-crypto';
import { recoverCredential,submitCredential } from './staff-credentials';
import type { CredentialInput,CredentialOutcome,StaffReceipts } from './staff-credentials';
import { Failure } from './api';
import type { Client } from './api';
import type { Outcome } from './command';
import { OwnerButton as Button } from './owner-catalog';

type Locale='lo'|'th'|'en';
type Theme={panel:string;ink:string;brand:string};
type Role='STAFF'|'PRODUCTION';
type Staff={id:string;name:string;username:string;active:boolean;version:number;roles:Role[];stationIds:string[]};
type Station={id:string;name:string;active:boolean};
const words={
  lo:{title:'ຈັດການພະນັກງານ',reload:'ໂຫຼດໃໝ່',more:'ລາຍຊື່ຕໍ່ໄປ',active:'ເປີດບັນຊີ',inactive:'ປິດບັນຊີ',STAFF:'ຮັບອໍເດີ',PRODUCTION:'ຈຸດຜະລິດ',
    station:'ເລືອກຈຸດຜະລິດ',save:'ກວດກ່ອນບັນທຶກ',confirm:'ຢືນຢັນປ່ຽນສິດ ແລະອອກຈາກລະບົບໃນບັນຊີນີ້',
    close:'ກັບຄືນ',conflict:'ຂໍ້ມູນປ່ຽນແລ້ວ. ໂຫຼດໃໝ່ແລະກວດຄືນ.',error:'ໂຫຼດ ຫຼືບັນທຶກບໍ່ໄດ້.',empty:'ບໍ່ມີບັນຊີພະນັກງານ',unknown:'ກວດຄຳສັ່ງເດີມກ່ອນສົ່ງໃໝ່.'},
  th:{title:'จัดการพนักงาน',reload:'โหลดใหม่',more:'รายการถัดไป',active:'เปิดบัญชี',inactive:'ปิดบัญชี',STAFF:'รับออเดอร์',PRODUCTION:'จุดผลิต',
    station:'เลือกจุดผลิต',save:'ตรวจก่อนบันทึก',confirm:'ยืนยันเปลี่ยนสิทธิ์และออกจากระบบบัญชีนี้',
    close:'ย้อนกลับ',conflict:'ข้อมูลเปลี่ยนไปแล้ว โหลดใหม่และตรวจอีกครั้ง',error:'โหลดหรือบันทึกไม่ได้',empty:'ไม่พบบัญชีพนักงาน',unknown:'ตรวจคำสั่งเดิมก่อนส่งใหม่'},
  en:{title:'Manage staff',reload:'Refresh',more:'Next page',active:'Account enabled',inactive:'Account disabled',STAFF:'Order-taking',PRODUCTION:'Production',
    station:'Assign production stations',save:'Review changes',confirm:'Confirm changes and sign this account out',
    close:'Back',conflict:'Data changed. Refresh and review.',error:'Could not load or save.',empty:'No staff accounts',unknown:'Check the original command before submitting again.'},
};
const credentialWords={
  lo:{create:'ສ້າງບັນຊີ',reset:'ຕັ້ງລະຫັດໃໝ່',name:'ຊື່ພະນັກງານ',username:'ຊື່ເຂົ້າລະບົບ (a–z, 0–9, _ ຫຼື .)',
    password:'ລະຫັດຜ່ານໃໝ່ (12 ຕົວຂຶ້ນໄປ)',repeat:'ພິມລະຫັດອີກເທື່ອ',createConfirm:'ຢືນຢັນສ້າງບັນຊີ',resetConfirm:'ຢືນຢັນຕັ້ງລະຫັດ ແລະອອກຈາກລະບົບໃນທຸກເຄື່ອງ',
    check:'ກວດຜົນກັບເຊີບເວີ',checking:'ຍັງບໍ່ຢືນຢັນຜົນ. ລະບົບຈະບໍ່ສົ່ງລະຫັດຊ້ຳ.',missing:'ຍັງບໍ່ພົບຜົນ. ຄຳສັ່ງເກົ່າອາດຍັງປະມວນຜົນຢູ່. ກວດອີກຄັ້ງ ແລະໂຫຼດບັນຊີໃໝ່ກ່ອນເລີ່ມໃໝ່.',
    dismiss:'ກວດແລ້ວ: ລ້າງລາຍການລໍຖ້າໃນເຄື່ອງນີ້',done:'ເຊີບເວີຢືນຢັນແລ້ວ.',invalid:'ກວດຊື່ເຂົ້າລະບົບ ແລະໃຊ້ລະຫັດທີ່ເດົາຍາກ ໂດຍບໍ່ມີຊື່ເຂົ້າລະບົບຢູ່ໃນລະຫັດ.'},
  th:{create:'สร้างบัญชี',reset:'ตั้งรหัสผ่านใหม่',name:'ชื่อพนักงาน',username:'ชื่อผู้ใช้ (a–z, 0–9, _ หรือ .)',
    password:'รหัสผ่านใหม่ (อย่างน้อย 12 ตัว)',repeat:'พิมพ์รหัสผ่านอีกครั้ง',createConfirm:'ยืนยันสร้างบัญชี',resetConfirm:'ยืนยันตั้งรหัสและออกจากระบบทุกเครื่อง',
    check:'ตรวจผลกับเซิร์ฟเวอร์',checking:'ยังไม่ยืนยันผล ระบบจะไม่ส่งรหัสซ้ำ',missing:'ยังไม่พบผล คำสั่งเดิมอาจยังประมวลผลอยู่ ตรวจผลอีกครั้งและโหลดรายชื่อใหม่ก่อนเริ่มใหม่',
    dismiss:'ตรวจแล้ว: ล้างรายการรอบนเครื่องนี้',done:'เซิร์ฟเวอร์ยืนยันแล้ว',invalid:'ตรวจชื่อผู้ใช้และใช้รหัสที่เดายากและไม่มีชื่อผู้ใช้ปนอยู่'},
  en:{create:'Create account',reset:'Reset password',name:'Staff name',username:'Username (a–z, 0–9, _ or .)',
    password:'New password (at least 12 characters)',repeat:'Re-enter password',createConfirm:'Confirm account creation',resetConfirm:'Confirm reset and sign out all devices',
    check:'Check server receipt',checking:'Result not confirmed. The password will not be resent.',missing:'No receipt yet. The original request may still be processing. Check again and refresh the staff list before starting over.',
    dismiss:'Reviewed: clear this device’s pending check',done:'Confirmed by the server.',invalid:'Check the username and use a hard-to-guess password that does not contain the username.'},
};
export const ownerStaffTitle=(locale:Locale)=>words[locale].title;
const allRoles=['STAFF','PRODUCTION'] as const;

async function getStations(api:Client,loc:string,userId:string){
  const stations:Station[]=[];
  let after:string|undefined,version:number|undefined;
  for(let page=0;page<6;page++){
    const next=await api.read<{stations:Station[];nextCursor:string|null;catalogVersion:number}>('/stations','GET',{loc,userId,query:{after}});
    if(version!==undefined&&version!==next.catalogVersion)throw new Failure('STAFF_CONFLICT');
    stations.push(...next.stations);
    if(next.nextCursor===null)return stations;
    if(next.nextCursor===after)throw new Failure('STAFF_CONFLICT');
    after=next.nextCursor;version=next.catalogVersion;
  }
  throw new Failure('STAFF_PAGE_LIMIT');
}
export function OwnerStaff({api,loc,userId,locale,theme,enabled,submit,onExpired,openReceipts}:{
  api:Client;loc:string;userId:string;locale:Locale;theme:Theme;enabled:boolean;onExpired:()=>void;
  submit:(route:string,body:Record<string,unknown>)=>Promise<Outcome<unknown>|undefined>;
  openReceipts:()=>Promise<StaffReceipts>;
}){
  const t=words[locale],c=credentialWords[locale];
  const [after,nextPage]=useState<string>();
  const [next,setNext]=useState<string|null>(null);
  const [rows,setRows]=useState<Staff[]>([]);
  const [stations,setStations]=useState<Station[]>([]);
  const [mutation,setMutation]=useState(0);
  const [loading,setLoading]=useState(true);
  const [selected,select]=useState<Staff>();
  const [roles,setRoles]=useState<Role[]>([]);
  const [targetStations,setTargetStations]=useState<string[]>([]);
  const [active,setActive]=useState(true);
  const [review,setReview]=useState(false);
  const [error,setError]=useState<string>();
  const lock=useRef(false);
  const [busy,setBusy]=useState(false);
  const [mode,setMode]=useState<'create'|'reset'>();
  const [username,setUsername]=useState('');
  const [name,setName]=useState('');
  const [password,setPassword]=useState('');
  const [repeat,setRepeat]=useState('');
  const [receipt,setReceipt]=useState<string|null>();
  const [credentialStatus,setCredentialStatus]=useState<CredentialOutcome['state']>();
  const [checkedRoster,setCheckedRoster]=useState(false);
  const lifetime=useRef(0);
  useEffect(()=>{
    lifetime.current++;
    const subscription=AppState.addEventListener('change',state=>{
      if(state!=='active'){setPassword('');setRepeat('');setReview(false);}
    });
    return ()=>{lifetime.current++;subscription.remove();};
  },[]);
  useEffect(()=>{
    let current=true;
    setReceipt(undefined);
    void openReceipts().then(x=>x.read({userId,locationId:loc})).then(key=>{if(current)setReceipt(key);})
      .catch(()=>{if(current)setError('UNAVAILABLE');});
    return ()=>{current=false;};
  },[openReceipts,userId,loc]);
  function leaveForm(){
    select(undefined);setMode(undefined);setPassword('');setRepeat('');setReview(false);setUsername('');setName('');
  }
  function begin(kind:'create'|'reset'){
    setMode(kind);setCredentialStatus(undefined);setError(undefined);setReview(false);
    if(kind==='create'){select(undefined);setRoles(['STAFF']);setTargetStations([]);setUsername('');setName('');}
  }
  const normalizedUser=username.trim().toLowerCase();
  const formUser=mode==='create'?normalizedUser:(selected?.username??'');
  const validPassword=password.length>=12&&password===repeat&&
    !password.toLowerCase().includes(formUser);
  const validCreation=/^[a-z0-9_.]{3,30}$/.test(normalizedUser)&&name.trim().length>0;
  async function credentials(action:'submit'|'recover'|'dismiss'){
    if(lock.current||!enabled||receipt===undefined)return;
    if(action==='submit'&&(receipt!==null||!mode||!validPassword||(mode==='create'?!validCreation||!valid:!selected)))return;
    if(action!=='submit'&&!receipt)return;
    if(action==='dismiss'&&(credentialStatus!=='missing'||!checkedRoster))return;
    if(action==='submit'&&!review){setReview(true);return;}
    const run=lifetime.current,stillHere=()=>lifetime.current===run;
    const scope={userId,locationId:loc};
    const request:CredentialInput|undefined=action==='submit'?(mode==='create'?
      {kind:'create',name,username:normalizedUser,password,assignments:{roles,stationIds:targetStations}}:
      selected?{kind:'reset',id:selected.id,expectedVersion:selected.version,password}:undefined):undefined;
    lock.current=true;setBusy(true);setError(undefined);setPassword('');setRepeat('');setReview(false);
    try{
      const store=await openReceipts();
      if(!stillHere())return;
      let result=action==='recover'&&receipt?await recoverCredential(api,store,scope,receipt,stillHere):undefined;
      if(action==='dismiss'&&receipt){
        result=await recoverCredential(api,store,scope,receipt,stillHere);
        if(result.state==='missing'&&stillHere()){await store.clear(scope,receipt);result=undefined;leaveForm();}
      }
      if(request)result=await submitCredential(api,store,scope,randomUUID(),request,stillHere);
      const saved=await store.read(scope);
      if(!stillHere())return;
      setReceipt(saved);setCredentialStatus(result?.state);
      if(result?.state==='committed'){leaveForm();nextPage(undefined);setMutation(n=>n+1);}
      else if(result?.state==='blocked')setError(result.code);
      else if(result?.state==='quarantined'){
        if(result.code==='UNAUTHENTICATED')onExpired();
        else setError(result.code);
      }
    }catch{
      if(stillHere()){
        setReceipt(undefined);setError('UNAVAILABLE');
        void openReceipts().then(x=>x.read(scope)).then(key=>{if(stillHere())setReceipt(key);}).catch(()=>{});
      }
    }finally{lock.current=false;if(stillHere())setBusy(false);}
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: mutation invalidates the current scoped reads
  useEffect(()=>{
    let mounted=true;
    setLoading(true);setCheckedRoster(false);setRows([]);setStations([]);setNext(null);setError(undefined);
    void Promise.all([api.read<{staff:Staff[];nextCursor:string|null}>('/staff','GET',{loc,userId,query:{after}}),getStations(api,loc,userId)]).then(([page,available])=>{
      if(!mounted)return;
      setRows(page.staff);setNext(page.nextCursor);setStations(available);setCheckedRoster(true);
    }).catch(err=>{
      if(!mounted)return;
      setError(err instanceof Failure?err.code:'UNAVAILABLE');
      if(err instanceof Failure&&err.code==='UNAUTHENTICATED')onExpired();
    }).finally(()=>{if(mounted)setLoading(false);});
    return ()=>{mounted=false;};
  },[api,loc,userId,after,mutation,onExpired]);
  function edit(row:Staff){
    leaveForm();setCredentialStatus(undefined);select(row);setRoles(row.roles);setTargetStations(row.stationIds);setActive(row.active);setReview(false);setError(undefined);
  }
  function toggleRole(role:Role){
    const hasRole=roles.includes(role);
    setRoles(hasRole?roles.filter(x=>x!==role):[...roles,role]);
    if(role==='PRODUCTION'&&hasRole)setTargetStations([]);
    setReview(false);
  }
  const blocked=!enabled||loading||busy||receipt!==null||error==='STAFF_CONFLICT';
  const selectedStations=stations.filter(x=>targetStations.includes(x.id));
  const valid=roles.length>0&&(roles.includes('PRODUCTION')?
    targetStations.length>=1&&targetStations.length<=24&&targetStations.length===selectedStations.length&&selectedStations.every(x=>x.active):
    targetStations.length===0);
  const changed=selected&&(active!==selected.active||JSON.stringify([...roles].sort())!==JSON.stringify([...selected.roles].sort())||
    JSON.stringify([...targetStations].sort())!==JSON.stringify([...selected.stationIds].sort()));
  async function apply(){
    if(!selected||blocked||!valid||!changed||lock.current)return;
    if(!review){setReview(true);return;}
    lock.current=true;setBusy(true);setError(undefined);
    try{
      const result=await submit(`/staff/${selected.id}`,{expectedVersion:selected.version,active,assignments:{roles,stationIds:targetStations}});
      if(result?.state==='committed'){select(undefined);setMutation(n=>n+1);}
      else if(result?.state==='blocked')setError(result.code==='REFRESH_REQUIRED'?'STAFF_CONFLICT':result.code);
      else if(result?.state==='quarantined'){setError(result.code);if(result.code==='UNAUTHENTICATED')onExpired();}
      else setError('UNKNOWN');
    }finally{lock.current=false;setBusy(false);setReview(false);}
  }
  return <View style={[styles.panel,{backgroundColor:theme.panel}]}>
    <Text accessibilityRole="header" style={[styles.header,{color:theme.ink}]}>{t.title}</Text>
    <View style={styles.row}>
      {(selected||mode)&&<Button title={t.close} theme={theme} disabled={busy} press={leaveForm}/>}
      <Button title={t.reload} theme={theme} disabled={loading||busy} press={()=>{leaveForm();nextPage(undefined);setMutation(n=>n+1);}}/>
    </View>
    {loading&&<BusyIndicator color={theme.brand}/>}
    {error&&<Text accessibilityRole="alert" style={{color:theme.ink}}>{error==='STAFF_CONFLICT'?t.conflict:error==='UNKNOWN'?t.unknown:error==='INVALID_INPUT'?c.invalid:t.error}</Text>}
    {receipt&&<>
      <Text accessibilityRole="alert" style={{color:theme.ink}}>{credentialStatus==='missing'?c.missing:c.checking}</Text>
      <Button title={c.check} theme={theme} disabled={!enabled||busy} press={()=>{setCheckedRoster(false);void credentials('recover');}}/>
      {credentialStatus==='missing'&&<Button title={c.dismiss} theme={theme} disabled={!enabled||busy||loading||!checkedRoster} press={()=>void credentials('dismiss')}/>}
    </>}
    {credentialStatus==='committed'&&<Text accessibilityRole="alert" style={{color:theme.ink}}>{c.done}</Text>}
    {!selected&&!mode&&!loading&&<>
      <Button title={c.create} theme={theme} disabled={blocked} press={()=>begin('create')}/>
      {!rows.length&&!error&&<Text style={{color:theme.ink}}>{t.empty}</Text>}
      {rows.map(row=><Button key={row.id} theme={theme} disabled={blocked} title={`${row.name} · ${row.username} · ${row.active?t.active:t.inactive}`}
        press={()=>edit(row)}/>)}
      {next!==null&&<Button title={t.more} theme={theme} disabled={loading} press={()=>nextPage(next)}/>}
    </>}
    {selected&&<Text style={{color:theme.ink}}>{selected.name} · {selected.username}</Text>}
    {selected&&!mode&&<>
      <Button title={c.reset} theme={theme} disabled={blocked} press={()=>begin('reset')}/>
      <Button title={active?t.active:t.inactive} theme={theme} selected={active} disabled={blocked} press={()=>{setActive(!active);setReview(false);}}/>
    </>}
    {mode==='create'&&<>
      <TextInput accessibilityLabel={c.name} placeholder={c.name} placeholderTextColor={theme.ink} value={name} maxLength={80}
        style={[styles.input,{color:theme.ink,borderColor:theme.ink}]} editable={!blocked} onChangeText={text=>{setName(text);setReview(false);}}/>
      <TextInput accessibilityLabel={c.username} placeholder={c.username} placeholderTextColor={theme.ink} value={username} maxLength={30}
        style={[styles.input,{color:theme.ink,borderColor:theme.ink}]} editable={!blocked} autoCapitalize="none" autoCorrect={false}
        onChangeText={text=>{setUsername(text);setReview(false);}}/>
    </>}
    {((selected&&!mode)||mode==='create')&&<>
      <View style={styles.row}>{allRoles.map(role=><Button key={role} title={t[role]} theme={theme} disabled={blocked}
        selected={roles.includes(role)} press={()=>toggleRole(role)}/>)}</View>
      {roles.includes('PRODUCTION')&&<>
        <Text style={{color:theme.ink}}>{t.station}</Text>
        <View style={styles.row}>{stations.filter(x=>x.active||targetStations.includes(x.id)).map(x=>{
          const included=targetStations.includes(x.id);
          return <Button key={x.id} title={x.name} theme={theme} selected={included} disabled={blocked||(!included&&(!x.active||targetStations.length>=24))}
            press={()=>{setTargetStations(old=>included?old.filter(y=>y!==x.id):[...old,x.id]);setReview(false);}}/>;
        })}</View>
      </>}
      {!mode&&<Button title={review?t.confirm:t.save} theme={theme} disabled={blocked||!valid||!changed} press={()=>void apply()}/>}
    </>}
    {mode&&<>
      <TextInput accessibilityLabel={c.password} placeholder={c.password} placeholderTextColor={theme.ink}
        style={[styles.input,{color:theme.ink,borderColor:theme.ink}]} value={password} maxLength={128} editable={!blocked} autoCapitalize="none"
        contextMenuHidden autoComplete="off" textContentType="none" autoCorrect={false} spellCheck={false} secureTextEntry
        onChangeText={text=>{setPassword(text);setReview(false);}}/>
      <TextInput accessibilityLabel={c.repeat} placeholder={c.repeat} placeholderTextColor={theme.ink}
        style={[styles.input,{color:theme.ink,borderColor:theme.ink}]} value={repeat} maxLength={128} editable={!blocked} autoCapitalize="none"
        contextMenuHidden autoComplete="off" textContentType="none" autoCorrect={false} spellCheck={false} secureTextEntry
        onChangeText={text=>{setRepeat(text);setReview(false);}}/>
      <Button title={review?(mode==='create'?c.createConfirm:c.resetConfirm):t.save} theme={theme}
        disabled={blocked||!validPassword||(mode==='create'&&(!valid||!validCreation))} press={()=>void credentials('submit')}/>
    </>}
  </View>;
}
const styles=StyleSheet.create({panel:{padding:16,borderRadius:16,gap:10},header:{fontSize:22,fontWeight:'600'},input:{minHeight:48,borderWidth:1,borderRadius:8,padding:10},row:{flexDirection:'row',flexWrap:'wrap',gap:8}});
