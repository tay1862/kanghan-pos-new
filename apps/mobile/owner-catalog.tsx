import { useEffect,useRef,useState } from 'react';
import { Pressable,StyleSheet,View } from 'react-native';
import { Text,TextInput } from './native-typography';
import { BusyIndicator } from './busy-indicator';
import { Failure } from './api';
import type { Client } from './api';
import type { Outcome } from './command';

type Language='lo'|'th'|'en';
type Theme={ink:string;panel:string;brand:string};
type Kind='products'|'categories'|'stations';
type Item={id:string;name:string;code?:string;active?:boolean;categoryId?:string;priceLak?:number;defaultStationId?:string|null;
  primaryStationId?:string|null;fallbackStationIds?:string[];sortOrder?:number;archivedAt?:string|null};
type CatalogPage={catalogVersion:number;nextCursor:string|null}&Partial<Record<Kind,Item[]>>;
type Form={id:string;name:string;code:string;active:boolean;categoryId:string;price:string;stationId:string;fallbacks:string[];sortOrder:string;reason:string};
const empty:Form={id:'',name:'',code:'',active:true,categoryId:'',price:'',stationId:'',fallbacks:[],sortOrder:'0',reason:''};
const modes=['products','categories','stations'] as const;
const route={products:'/catalog/products',categories:'/categories',stations:'/stations'};
const identifiers=/^[a-z0-9][a-z0-9_-]{0,79}$/;
const labels={
  lo:{title:'ຈັດການເມນູ',products:'ເມນູ',categories:'ໝວດ',stations:'ຈຸດຄົວ',new:'ເພີ່ມໃໝ່',close:'ປິດແບບຟອມ',reload:'ໂຫຼດໃໝ່',save:'ບັນທຶກ',
    name:'ຊື່',id:'ລະຫັດ (a-z, 0-9, _ ຫຼື -)',code:'ລະຫັດຈຸດຄົວ',price:'ລາຄາ (ກີບ)',sort:'ລຳດັບ',reason:'ເຫດຜົນ',active:'ເປີດໃຊ້',inactive:'ປິດໃຊ້',
    station:'ຈຸດຫຼັກ',byCategory:'ຕາມໝວດ',none:'ບໍ່ມີ',fallback:'ຈຸດຄົວສຳຮອງ (ຕາມລຳດັບທີ່ເລືອກ)',archive:'ເກັບເຂົ້າຄັງ',confirm:'ຢືນຢັນເກັບເຂົ້າຄັງ',
    saved:'ບັນທຶກແລ້ວ',denied:'ບໍ່ມີສິດ',conflict:'ເມນູປ່ຽນແລ້ວ. ໂຫຼດໃໝ່ແລະກວດຄືນ.',badRoute:'ກວດຈຸດຫຼັກແລະຈຸດສຳຮອງຄືນ.',
    inUse:'ໝວດນີ້ຍັງມີເມນູເປີດຂາຍ.',error:'ໂຫຼດ ຫຼືບັນທຶກບໍ່ໄດ້. ກວດເນັດແລ້ວລອງໃໝ່.',unknown:'ຍັງບໍ່ຢືນຢັນ. ກວດຄຳສັ່ງເດີມກ່ອນ.',tax:'ຍັງບໍ່ເປີດຕັ້ງ VAT ຈົນກວ່າຢືນຢັນນະໂຍບາຍ.'},
  th:{title:'จัดการเมนู',products:'เมนู',categories:'หมวด',stations:'จุดผลิต',new:'เพิ่มใหม่',close:'ปิดฟอร์ม',reload:'โหลดใหม่',save:'บันทึก',
    name:'ชื่อ',id:'รหัส (a-z, 0-9, _ หรือ -)',code:'รหัสจุดผลิต',price:'ราคา (กีบ)',sort:'ลำดับ',reason:'เหตุผล',active:'เปิดใช้งาน',inactive:'ปิดใช้งาน',
    station:'จุดหลัก',byCategory:'ใช้ค่าของหมวด',none:'ไม่มี',fallback:'จุดสำรอง (ตามลำดับที่เลือก)',archive:'เก็บเข้าคลัง',confirm:'ยืนยันเก็บเข้าคลัง',
    saved:'บันทึกแล้ว',denied:'ไม่มีสิทธิ์',conflict:'เมนูเปลี่ยนแล้ว โหลดใหม่และตรวจอีกครั้ง',badRoute:'ตรวจจุดหลักและจุดสำรอง',
    inUse:'หมวดนี้ยังมีเมนูที่เปิดขาย',error:'โหลดหรือบันทึกไม่ได้ ตรวจเน็ตแล้วลองอีกครั้ง',unknown:'ยังไม่ยืนยัน ตรวจคำสั่งเดิมก่อน',tax:'ยังไม่เปิดใช้ VAT จนกว่าจะยืนยันนโยบาย'},
  en:{title:'Manage menu',products:'Products',categories:'Categories',stations:'Stations',new:'Add new',close:'Close editor',reload:'Refresh',save:'Save',
    name:'Name',id:'ID (a-z, 0-9, _ or -)',code:'Station code',price:'Price (LAK)',sort:'Sort order',reason:'Reason',active:'Active',inactive:'Inactive',
    station:'Primary station',byCategory:'Use category default',none:'None',fallback:'Fallback stations (in selection order)',archive:'Archive',confirm:'Confirm archive',
    saved:'Saved',denied:'Access denied',conflict:'The catalog changed. Refresh and review.',badRoute:'Check the primary and fallback stations.',
    inUse:'This category still has active products.',error:'Could not load or save. Check your connection and try again.',unknown:'Not confirmed. Check the original command first.',tax:'VAT settings are unavailable until policy is confirmed.'},
};
export const ownerCatalogTitle=(locale:Language)=>labels[locale].title;

async function loadPages(api:Client,kind:Kind,loc:string,userId:string){
  let catalogVersion:number|undefined;
  const rows:Item[]=[];
  let after:string|undefined;
  for(let page=0;page<10;page++){
    const response=await api.read<CatalogPage>(route[kind],'GET',{loc,userId,query:{after}});
    if(catalogVersion!==undefined&&catalogVersion!==response.catalogVersion)throw new Failure('CATALOG_CONFLICT');
    catalogVersion=response.catalogVersion;
    rows.push(...(response[kind]??[]));
    if(response.nextCursor===null)return {catalogVersion,rows};
    if(response.nextCursor===after)throw new Failure('CATALOG_CONFLICT');
    after=response.nextCursor;
  }
  throw new Failure('CATALOG_PAGE_LIMIT');
}

export function OwnerButton({title,theme,selected=false,disabled=false,press}:{title:string;theme:Theme;selected?:boolean;disabled?:boolean;press:()=>void}){
  return <Pressable accessibilityRole="button" accessibilityState={{selected,disabled}} disabled={disabled}
    onPress={press} style={[styles.button,{borderColor:theme.brand,backgroundColor:selected?theme.brand:theme.panel,opacity:disabled?0.55:1}]}>
    <Text style={{color:selected?'white':theme.ink}}>{title}</Text>
  </Pressable>;
}
export function OwnerCatalog({api,loc,userId,locale,theme,enabled,submit,onExpired}:{
  api:Client;loc:string;userId:string;locale:Language;theme:Theme;enabled:boolean;
  submit:(route:string,body:Record<string,unknown>)=>Promise<Outcome<unknown>|undefined>;onExpired:()=>void;
}){
  const t=labels[locale];
  const [kind,choose]=useState<Kind>('products');
  const [version,setVersion]=useState<number>();
  const [data,setData]=useState<Partial<Record<Kind,Item[]>>>({});
  const [loading,setLoading]=useState(true);
  const [generation,reload]=useState(0);
  const [message,setMessage]=useState<string>();
  const [entry,select]=useState<Item|null>();
  const [form,setForm]=useState<Form>(empty);
  const [confirm,setConfirm]=useState(false);
  const serial=useRef(false);
  const [saving,setSaving]=useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: generation explicitly invalidates the current server reads
  useEffect(()=>{
    let active=true;
    setLoading(true);setVersion(undefined);
    void Promise.all(modes.map(async type=>[type,await loadPages(api,type,loc,userId)] as const)).then(pages=>{
      if(!active)return;
      if(new Set(pages.map(([,x])=>x.catalogVersion)).size!==1)throw new Failure('CATALOG_CONFLICT');
      setVersion(pages[0][1].catalogVersion);
      setData(Object.fromEntries(pages.map(([type,x])=>[type,x.rows])));
    }).catch(err=>{
      if(!active)return;
      setData({});setMessage(err instanceof Failure?err.code:'UNAVAILABLE');
      if(err instanceof Failure&&err.code==='UNAUTHENTICATED')onExpired();
    }).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[api,loc,userId,generation,onExpired]);

  const edit=(item:Item|null)=>{
    if(saving)return;
    select(item);setConfirm(false);setMessage(undefined);
    setForm(item?{id:item.id,name:item.name,code:item.code??'',active:item.active??true,categoryId:item.categoryId??'',
      price:item.priceLak===undefined?'':String(item.priceLak),stationId:item.primaryStationId??item.defaultStationId??'',
      fallbacks:item.fallbackStationIds??[],sortOrder:String(item.sortOrder??0),reason:''}:empty);
  };
  function change<K extends keyof Form>(k:K,v:Form[K]){setForm(old=>({...old,[k]:v}));setConfirm(false);}
  const offlineBlocked=!enabled||loading||version===undefined||saving;
  const price=Number(form.price),sortOrder=Number(form.sortOrder);
  const valid=!!form.name.trim()&&identifiers.test(form.id)&&!!form.reason.trim()&&
    (kind==='stations'?identifiers.test(form.code):kind==='categories'?/^\d{1,4}$/.test(form.sortOrder)&&sortOrder<=9999:
      identifiers.test(form.categoryId)&&/^\d+$/.test(form.price)&&Number.isSafeInteger(price));
  async function save(archived:boolean){
    if(serial.current||offlineBlocked||version===undefined||entry===undefined||(!archived&&!valid)||!form.reason.trim())return;
    if(archived&&(!entry||kind==='stations'||!confirm)){setConfirm(true);return;}
    const base={expectedCatalogVersion:version,reason:form.reason.trim()};
    const fieldSet=kind==='stations'?{active:form.active,...(entry?{}:{code:form.code})}:
      kind==='categories'?{defaultStationId:form.stationId||null,sortOrder}:
      {priceLak:price,categoryId:form.categoryId,primaryStationId:form.stationId||null,fallbackStationIds:form.fallbacks};
    const body=archived?{...base,archive:true}:{...base,name:form.name.trim(),...fieldSet,...(entry?{}:{id:form.id})};
    serial.current=true;setSaving(true);setMessage(undefined);
    try{
      const result=await submit(`/${kind}${entry?`/${entry.id}`:''}`,body);
      if(result?.state==='committed'){select(undefined);setMessage('SAVED');reload(n=>n+1);}
      else if(result?.state==='blocked'){setMessage(result.code);if(['CATALOG_CONFLICT','REFRESH_REQUIRED'].includes(result.code))setVersion(undefined);}
      else if(result?.state==='quarantined'){setMessage(result.code);if(result.code==='UNAUTHENTICATED')onExpired();}
      else setMessage('UNCONFIRMED');
    }finally{serial.current=false;setSaving(false);setConfirm(false);}
  }
  const field=(k:'name'|'id'|'code'|'price'|'sortOrder'|'reason',caption:string,maxLength=120)=>
    <TextInput accessibilityLabel={caption} placeholder={caption} placeholderTextColor={theme.ink} value={form[k]}
      keyboardType={k==='price'||k==='sortOrder'?'number-pad':'default'} autoCapitalize={k==='id'||k==='code'?'none':'sentences'}
      maxLength={maxLength} editable={!offlineBlocked&&(!(k==='id'||k==='code')||!entry)}
      onChangeText={v=>change(k,v)} style={[styles.field,{color:theme.ink,borderColor:theme.brand}]}/>;
  const stations=data.stations??[],categories=(data.categories??[]).filter(x=>!x.archivedAt);
  const primary=form.stationId||categories.find(x=>x.id===form.categoryId)?.defaultStationId;
  const notice=message&&({SAVED:t.saved,FORBIDDEN:t.denied,UNAUTHENTICATED:t.denied,CATEGORY_IN_USE:t.inUse,
    CATALOG_CONFLICT:t.conflict,REFRESH_REQUIRED:t.conflict,ROUTE_UNAVAILABLE:t.badRoute,UNCONFIRMED:t.unknown}[message]??t.error);
  return <View style={[styles.panel,{backgroundColor:theme.panel}]}>
    <Text accessibilityRole="header" style={[styles.header,{color:theme.ink}]}>{t.title}</Text>
    <View style={styles.row}>
      {modes.map(x=><OwnerButton key={x} title={t[x]} selected={kind===x} disabled={saving} theme={theme}
        press={()=>{choose(x);select(undefined);setMessage(undefined);}}/>)}
      <OwnerButton title={t.reload} theme={theme} disabled={loading||saving} press={()=>{select(undefined);setMessage(undefined);reload(n=>n+1);}}/>
    </View>
    <Text style={{color:theme.ink}}>{t.tax}</Text>
    {loading&&<BusyIndicator color={theme.brand}/>}
    {notice&&<Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{color:theme.ink}}>{notice}</Text>}
    {entry===undefined&&<>
      <OwnerButton title={t.new} theme={theme} disabled={offlineBlocked} press={()=>edit(null)}/>
      {(data[kind]??[]).map(x=><OwnerButton key={x.id} title={`${x.name}${x.archivedAt?` · ${t.archive}`:x.active===false?` · ${t.inactive}`:''}`}
        disabled={offlineBlocked||!!x.archivedAt} theme={theme} press={()=>edit(x)}/>)}
    </>}
    {entry!==undefined&&<>
      <OwnerButton title={t.close} theme={theme} disabled={saving} press={()=>select(undefined)}/>
      {field('id',t.id,80)}{field('name',t.name)}
      {kind==='stations'&&<>
        {field('code',t.code,80)}
        <OwnerButton title={form.active?t.active:t.inactive} theme={theme} disabled={offlineBlocked} selected={form.active} press={()=>change('active',!form.active)}/>
      </>}
      {kind==='categories'&&field('sortOrder',t.sort,4)}
      {kind==='products'&&<>
        {field('price',t.price,16)}
        <Text style={{color:theme.ink}}>{t.categories}</Text>
        <View style={styles.row}>{categories.map(x=><OwnerButton key={x.id} title={x.name} theme={theme} disabled={offlineBlocked}
          selected={form.categoryId===x.id} press={()=>{change('categoryId',x.id);change('fallbacks',[]);}}/>)}</View>
      </>}
      {kind!=='stations'&&<>
        <Text style={{color:theme.ink}}>{t.station}</Text>
        <View style={styles.row}>
          <OwnerButton title={kind==='products'?t.byCategory:t.none} theme={theme} selected={!form.stationId} disabled={offlineBlocked}
            press={()=>{change('stationId','');change('fallbacks',[]);}}/>
          {stations.filter(x=>x.active||form.stationId===x.id).map(x=><OwnerButton key={x.id} title={x.name} theme={theme} disabled={offlineBlocked||!x.active}
            selected={form.stationId===x.id} press={()=>{change('stationId',x.id);change('fallbacks',form.fallbacks.filter(y=>y!==x.id));}}/>)}
        </View>
      </>}
      {kind==='products'&&<>
        <Text style={{color:theme.ink}}>{t.fallback}</Text>
        <View style={styles.row}>{stations.filter(x=>x.id!==primary&&(x.active||form.fallbacks.includes(x.id))).map(x=>{
          const order=form.fallbacks.indexOf(x.id);
          return <OwnerButton key={x.id} title={order>=0?`${order+1}. ${x.name}`:x.name} theme={theme} selected={order>=0}
            disabled={offlineBlocked||(order<0&&(!x.active||form.fallbacks.length>=8))}
            press={()=>change('fallbacks',order>=0?form.fallbacks.filter(y=>y!==x.id):[...form.fallbacks,x.id])}/>;
        })}</View>
      </>}
      {field('reason',t.reason,250)}
      <View style={styles.row}>
        <OwnerButton title={t.save} theme={theme} disabled={offlineBlocked||!valid} press={()=>void save(false)}/>
        {entry&&kind!=='stations'&&<OwnerButton title={confirm?t.confirm:t.archive} theme={theme} disabled={offlineBlocked||!form.reason.trim()}
          press={()=>void save(true)}/>}
      </View>
    </>}
  </View>;
}
const styles=StyleSheet.create({
  panel:{padding:16,gap:10,borderRadius:16},header:{fontSize:22,fontWeight:'600'},
  row:{flexDirection:'row',flexWrap:'wrap',gap:8},
  button:{minHeight:48,minWidth:48,borderWidth:1,borderRadius:12,paddingHorizontal:12,justifyContent:'center'},
  field:{minHeight:48,borderWidth:1,borderRadius:12,paddingHorizontal:12},
});
