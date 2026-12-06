import { useEffect,useRef,useState } from 'react';
import { StyleSheet,View } from 'react-native';
import { Text,TextInput } from './native-typography';
import { BusyIndicator } from './busy-indicator';
import { Failure } from './api';
import type { Client } from './api';
import type { Outcome } from './command';
import { OwnerButton } from './owner-catalog';
import { OwnerOperations } from './owner-operations';

type Locale='lo'|'th'|'en';
type Theme={panel:string;ink:string;brand:string};
type Draft={locationId:string;locationName:string;timezone:string;currency:'LAK';header:string;footer:string;version:number;vatStatus:'GATED';receiptStatus:'DRAFT'};
type Edit={header:string;footer:string;reason:string};
const route='/business-settings';
const empty:Edit={header:'',footer:'',reason:''};
const words={
  lo:{title:'ຕັ້ງຄ່າຮ້ານ',location:'ສາຂາ',timezone:'ເຂດເວລາ',currency:'ສະກຸນເງິນ',draft:'ຕົວຢ່າງໃບບິນຮ່າງ ບໍ່ແມ່ນໃບບິນຈິງ',
    header:'ຂໍ້ຄວາມຫົວໃບບິນ',footer:'ຂໍ້ຄວາມທ້າຍໃບບິນ',reason:'ເຫດຜົນທີ່ແກ້ໄຂ',review:'ກວດກ່ອນບັນທຶກ',confirm:'ຢືນຢັນບັນທຶກຮ່າງ',refresh:'ໂຫຼດໃໝ່',
    vat:'ຍັງບໍ່ເປີດຕັ້ງ VAT ຈົນກວ່າຢືນຢັນນະໂຍບາຍພາສີ.',error:'ໂຫຼດ ຫຼືບັນທຶກບໍ່ໄດ້.',conflict:'ຂໍ້ມູນປ່ຽນແລ້ວ. ໂຫຼດໃໝ່ແລະກວດຄືນ.',unknown:'ຍັງບໍ່ຢືນຢັນຜົນ. ກວດຄຳສັ່ງເດີມກ່ອນ.'},
  th:{title:'ตั้งค่าร้าน',location:'สาขา',timezone:'เขตเวลา',currency:'สกุลเงิน',draft:'ตัวอย่างใบเสร็จฉบับร่าง ไม่ใช่ใบเสร็จจริง',
    header:'ข้อความหัวใบเสร็จ',footer:'ข้อความท้ายใบเสร็จ',reason:'เหตุผลที่แก้ไข',review:'ตรวจก่อนบันทึก',confirm:'ยืนยันบันทึกร่าง',refresh:'โหลดใหม่',
    vat:'ยังตั้งค่า VAT ไม่ได้จนกว่าจะยืนยันนโยบายภาษี',error:'โหลดหรือบันทึกไม่ได้',conflict:'ข้อมูลเปลี่ยนไปแล้ว โหลดใหม่แล้วตรวจอีกครั้ง',unknown:'ยังไม่ยืนยันผล ตรวจคำสั่งเดิมก่อน'},
  en:{title:'Business settings',location:'Location',timezone:'Time zone',currency:'Currency',draft:'Draft receipt preview, not a real receipt',
    header:'Receipt header',footer:'Receipt footer',reason:'Reason for change',review:'Review changes',confirm:'Confirm draft save',refresh:'Refresh',
    vat:'VAT remains locked until tax policy is confirmed.',error:'Could not load or save.',conflict:'Settings changed. Refresh and review.',unknown:'Result not confirmed. Check the original command first.'},
};
export const ownerSettingsTitle=(locale:Locale)=>words[locale].title;

export function OwnerSettings({api,loc,userId,locale,theme,enabled,submit,onExpired}:{
  api:Client;loc:string;userId:string;locale:Locale;theme:Theme;enabled:boolean;onExpired:()=>void;
  submit:(route:string,body:Record<string,unknown>)=>Promise<Outcome<unknown>|undefined>;
}){
  const t=words[locale];
  const [draft,setDraft]=useState<Draft>();
  const [form,setForm]=useState<Edit>(empty);
  const [generation,reload]=useState(0);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [review,setReview]=useState(false);
  const [error,setError]=useState<string>();
  const locked=useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the operator can request a fresh server read
  useEffect(()=>{
    let current=true;
    setLoading(true);setDraft(undefined);setError(undefined);setReview(false);
    void api.read<Draft>(route,'GET',{loc,userId}).then(data=>{
      if(!current)return;
      if(data.locationId!==loc)throw new Failure('SCOPE_CHANGED');
      setDraft(data);setForm({header:data.header,footer:data.footer,reason:''});
    }).catch(e=>{
      if(!current)return;
      setError('UNAVAILABLE');if(e instanceof Failure&&e.code==='UNAUTHENTICATED')onExpired();
    }).finally(()=>{if(current)setLoading(false);});
    return ()=>{current=false;};
  },[api,loc,userId,onExpired,generation]);
  const blocked=!enabled||loading||busy||!draft||error==='SETTINGS_CONFLICT';
  const changed=draft&&(form.header.trim()!==draft.header||form.footer.trim()!==draft.footer);
  async function save(){
    if(!draft||blocked||!changed||!form.reason.trim()||locked.current)return;
    if(!review){setReview(true);return;}
    locked.current=true;setBusy(true);setError(undefined);
    try{
      const result=await submit(route,{expectedVersion:draft.version,header:form.header.trim(),footer:form.footer.trim(),reason:form.reason.trim()});
      if(result?.state==='committed')reload(n=>n+1);
      else if(result?.state==='blocked')setError(result.code==='REFRESH_REQUIRED'?'SETTINGS_CONFLICT':result.code);
      else if(result?.state==='quarantined'){
        setError(result.code);
        if(result.code==='UNAUTHENTICATED')onExpired();
      }else setError('UNKNOWN');
    }finally{locked.current=false;setBusy(false);setReview(false);}
  }
  const field=(name:keyof Edit,maxLength:number)=><TextInput accessibilityLabel={t[name]} placeholder={t[name]} placeholderTextColor={theme.ink}
    value={form[name]} editable={!blocked} maxLength={maxLength} style={[styles.input,{color:theme.ink,borderColor:theme.ink}]}
    onChangeText={value=>{setForm(v=>({...v,[name]:value}));setReview(false);}}/>;
  return <View style={[styles.panel,{backgroundColor:theme.panel}]}>
    <Text accessibilityRole="header" style={[styles.heading,{color:theme.ink}]}>{t.title}</Text>
    <OwnerOperations api={api} loc={loc} userId={userId} locale={locale} theme={theme} onExpired={onExpired}/>
    <OwnerButton title={t.refresh} theme={theme} disabled={loading||busy} press={()=>reload(n=>n+1)}/>
    {loading&&<BusyIndicator color={theme.brand}/>}
    {error&&<Text accessibilityRole="alert" style={{color:theme.ink}}>{error==='SETTINGS_CONFLICT'?t.conflict:error==='UNKNOWN'?t.unknown:t.error}</Text>}
    {draft&&<>
      <Text style={{color:theme.ink}}>{t.location}: {draft.locationName}</Text>
      <Text style={{color:theme.ink}}>{t.timezone}: {draft.timezone} · {t.currency}: {draft.currency}</Text>
      <Text style={{color:theme.ink}}>{t.vat}</Text>
      {field('header',80)}{field('footer',120)}{field('reason',120)}
      <View style={[styles.preview,{borderColor:theme.ink}]}>
        <Text accessibilityRole="header" style={{color:theme.ink}}>{t.draft}</Text>
        <Text style={{color:theme.ink}}>{form.header.trim()||draft.locationName}</Text>
        {!!form.footer.trim()&&<Text style={{color:theme.ink}}>{form.footer.trim()}</Text>}
      </View>
      <OwnerButton title={review?t.confirm:t.review} theme={theme} disabled={blocked||!changed||!form.reason.trim()} press={()=>void save()}/>
    </>}
  </View>;
}
const styles=StyleSheet.create({panel:{padding:16,borderRadius:16,gap:10},heading:{fontSize:22,fontWeight:'600'},
  input:{minHeight:48,borderWidth:1,borderRadius:8,padding:10},preview:{gap:6,padding:12,borderWidth:1,borderRadius:8}});
