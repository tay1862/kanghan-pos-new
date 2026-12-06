import { useFonts } from 'expo-font';
import { createContext, Fragment,useContext } from 'react';
import type { PropsWithChildren,ReactNode } from 'react';
import { StyleSheet,Text as NativeText,TextInput as NativeTextInput } from 'react-native';
import type { TextInputProps,TextProps } from 'react-native';
import { inputScript,localScript,nativeFonts,textScriptRuns } from './typography';

const FontStatus=createContext(false);
const files={
  [nativeFonts.lao.regular]:require('@expo-google-fonts/noto-sans-lao/400Regular/NotoSansLao_400Regular.ttf'),
  [nativeFonts.lao.bold]:require('@expo-google-fonts/noto-sans-lao/700Bold/NotoSansLao_700Bold.ttf'),
  [nativeFonts.thai.regular]:require('@expo-google-fonts/noto-sans-thai/400Regular/NotoSansThai_400Regular.ttf'),
  [nativeFonts.thai.bold]:require('@expo-google-fonts/noto-sans-thai/700Bold/NotoSansThai_700Bold.ttf'),
};
export function NativeTypography({children}:PropsWithChildren){
  const [loaded]=useFonts(files);
  // Rendering and sign-in never depend on the fonts loading successfully.
  return <FontStatus.Provider value={loaded}>{children}</FontStatus.Provider>;
}
function flatten(value:ReactNode):string|null{
  if(typeof value==='string'||typeof value==='number')return String(value);
  if(value===null||value===undefined||typeof value==='boolean')return '';
  if(!Array.isArray(value))return null;
  let joined='';
  for(const part of value){const text=flatten(part);if(text===null)return null;joined+=text;}
  return joined;
}
export function Text({children,style,...props}:TextProps){
  const loaded=useContext(FontStatus);
  const plain=loaded?flatten(children):null;
  if(plain===null||!localScript(plain))return <NativeText {...props} style={style}>{children}</NativeText>;
  const weight=StyleSheet.flatten(style)?.fontWeight;
  const face=weight==='bold'||Number(weight)>=600?'bold':'regular';
  const runs=textScriptRuns(plain);
  if(runs.length===1&&runs[0].script!=='system'){
    return <NativeText {...props} style={[style,{fontFamily:nativeFonts[runs[0].script][face],fontWeight:'normal'}]}>{plain}</NativeText>;
  }
  return <NativeText {...props} style={style}>{runs.map(({script,value,start})=>
    script==='system'?<Fragment key={start}>{value}</Fragment>:
      <NativeText key={start} style={{fontFamily:nativeFonts[script][face],fontWeight:'normal'}}>{value}</NativeText>
  )}</NativeText>;
}
export function TextInput({style,...props}:TextInputProps){
  const loaded=useContext(FontStatus);
  const credential=Boolean(props.secureTextEntry||props.autoComplete?.includes('password')||props.textContentType?.toLowerCase().includes('password'));
  const script=loaded?inputScript(props.value??props.defaultValue??'',props.placeholder??'',credential):undefined;
  return <NativeTextInput {...props} style={script?[style,{fontFamily:nativeFonts[script].regular}]:style}/>;
}
