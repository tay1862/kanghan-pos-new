import { useState } from 'react';
import { Pressable,StyleSheet,View } from 'react-native';
import type { Language } from './device-preferences';
import { fontLicense } from './font-license';
import { Text } from './native-typography';

const labels={lo:'ລິຂະສິດຟອນ',th:'สัญญาอนุญาตแบบอักษร',en:'Font licenses'};
export function FontNotices({locale,ink}:{locale:Language;ink:string}){
  const [shown,setShown]=useState(false);
  return <View>
    <Pressable accessibilityRole="button" accessibilityState={{expanded:shown}} onPress={()=>setShown(v=>!v)} style={s.button}>
      <Text style={{color:ink,textDecorationLine:'underline'}}>{labels[locale]}</Text>
    </Pressable>
    {shown&&<Text selectable style={{color:ink}}>{fontLicense}</Text>}
  </View>;
}
const s=StyleSheet.create({button:{minHeight:48,justifyContent:'center',alignSelf:'flex-start',paddingHorizontal:4}});
