import type { VenueRole } from '@kanghan/contracts';
import { registerRootComponent } from 'expo';
import * as SecureStore from 'expo-secure-store';
import { useEffect,useRef,useState } from 'react';
import { Pressable,ScrollView,StyleSheet,useColorScheme,View } from 'react-native';
import { NativeTypography,Text } from './native-typography';
import { FontNotices } from './font-notices';
import { FeedbackSettings } from './busy-indicator';
import { SafeAreaProvider,SafeAreaView,initialWindowMetrics } from 'react-native-safe-area-context';

import { liveEnabled, SessionScreen } from './session';
import { defaultDevicePreferences,readDevicePreferences } from './device-preferences';
import type { DevicePreferences,Language,ThemeMode } from './device-preferences';

const strings = {
  lo: { preview:'ຕົວຢ່າງ UI · ບໍ່ມີການຂາຍຈິງ', role:'ເບິ່ງຕາມໜ້າທີ່', OWNER:'ເຈົ້າຂອງ', STAFF:'ພະນັກງານ', PRODUCTION:'ຈຸດຜະລິດ', home:'ໜ້າຫຼັກ', owner:'ຮັບເງິນ · ລາຍງານ', staff:'ບິນເປີດ · ອໍເດີ', kitchen:'ຄົວ · ບານ້ຳ · ຄາເຟ່' },
  th: { preview:'ตัวอย่าง UI · ไม่มีการขายจริง', role:'มุมมองตามหน้าที่', OWNER:'เจ้าของ', STAFF:'พนักงาน', PRODUCTION:'จุดผลิต', home:'หน้าหลัก', owner:'รับเงิน · รายงาน', staff:'บิลเปิด · ออเดอร์', kitchen:'ครัว · บาร์น้ำ · คาเฟ่' },
  en: { preview:'UI preview · No real sales', role:'Preview a role', OWNER:'Owner', STAFF:'Staff', PRODUCTION:'Production', home:'Home', owner:'Checkout · Reports', staff:'Open tickets · Orders', kitchen:'Kitchen · Drinks · Café' },
};
const roles: VenueRole[] = ['OWNER','STAFF','PRODUCTION'];
const locales = [{ key:'lo', label:'ລາວ' }, {key:'th',label:'ไทย'}, {key:'en',label:'English'}] as const;

function Preview() {
  const [prefs,setPrefs]=useState(defaultDevicePreferences);
  const last=useRef(prefs);
  const touched=useRef(false);
  const writes=useRef(Promise.resolve());
  const slot='kanghan.ui.v1';
  useEffect(()=>{
    let current=true;
    void SecureStore.getItemAsync(slot).then(raw=>{
      if(current&&!touched.current){const value=readDevicePreferences(raw);last.current=value;setPrefs(value);}
    }).catch(()=>{});
    return ()=>{current=false;};
  },[]);
  function choose(next:Partial<DevicePreferences>){
    touched.current=true;
    const saved={...last.current,...next};last.current=saved;setPrefs(saved);
    writes.current=writes.current.then(()=>SecureStore.setItemAsync(slot,JSON.stringify(saved))).catch(()=>{});
  }
  const locale=prefs.locale;
  const selectLocale=(value:Language)=>choose({locale:value});
  const [role, selectRole] = useState<VenueRole>('STAFF');
  const system=useColorScheme();
  const dark=prefs.theme==='dark'||(prefs.theme==='system'&&system==='dark');
  const ink = dark ? '#fff' : '#141414';
  const panel = dark ? '#202020' : '#fff';
  const background = dark ? '#111' : '#f2f2f2';
  const t = strings[locale];
  if(liveEnabled) return <FeedbackSettings locale={locale}><SafeAreaView style={{flex:1,backgroundColor:dark?'#171717':'#FFFFFF'}}><SessionScreen locale={locale} setLocale={selectLocale} dark={dark} theme={prefs.theme} setTheme={(theme:ThemeMode)=>choose({theme})}/></SafeAreaView></FeedbackSettings>;
  const tab = role === 'OWNER' ? t.owner : role === 'STAFF' ? t.staff : t.kitchen;
  return (
    <SafeAreaView style={{flex:1,backgroundColor:background}}><ScrollView contentInsetAdjustmentBehavior="never" style={{backgroundColor:background}} contentContainerStyle={styles.page}>
      <Text accessibilityRole="header" style={[styles.title,{color:ink}]}>Kanghan POS</Text>
      <Text style={[styles.copy,{color:ink}]}>{t.preview}</Text>
      <View style={styles.row}>
        {locales.map(l => (
          <Pressable key={l.key} accessibilityRole="button" accessibilityState={{selected:locale===l.key}}
            onPress={() => selectLocale(l.key)} style={[styles.button,{borderColor:ink, backgroundColor:locale===l.key?ink:panel}]}>
            <Text style={{color:locale===l.key?background:ink}}>{l.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text accessibilityRole="header" style={[styles.heading,{color:ink}]}>{t.role}</Text>
      <View style={styles.row}>
        {roles.map(r => (
          <Pressable key={r} accessibilityRole="button" accessibilityState={{selected:role===r}}
            onPress={() => selectRole(r)} style={[styles.button,{borderColor:ink, backgroundColor:role===r?ink:panel}]}>
            <Text style={{color:role===r?background:ink}}>{t[r]}</Text>
          </Pressable>
        ))}
      </View>
      <View style={[styles.card,{backgroundColor:panel}]}>
        <Text accessibilityRole="header" style={[styles.heading,{color:ink}]}>{t.home} · {t[role]}</Text>
        <Text style={[styles.copy,{color:ink}]}>{tab}</Text>
      </View>
      <FontNotices locale={locale} ink={ink}/>
    </ScrollView></SafeAreaView>
  );
}
const styles = StyleSheet.create({
  page:{paddingHorizontal:20,paddingTop:20,paddingBottom:28,gap:14},
  title:{fontSize:34,fontWeight:'700'},
  heading:{fontSize:20,fontWeight:'600'},
  copy:{fontSize:16},
  row:{flexDirection:'row',flexWrap:'wrap',gap:8},
  button:{borderWidth:1,borderRadius:18,minHeight:48,minWidth:64,paddingHorizontal:14,paddingVertical:10,justifyContent:'center',alignItems:'center'},
  card:{borderRadius:20,padding:18,gap:8},
});
function Root(){return <SafeAreaProvider initialMetrics={initialWindowMetrics}><NativeTypography><Preview/></NativeTypography></SafeAreaProvider>;}
registerRootComponent(Root);
