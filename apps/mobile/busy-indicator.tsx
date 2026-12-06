import { createContext,useContext,useEffect,useState } from 'react';
import type { PropsWithChildren } from 'react';
import { AccessibilityInfo,ActivityIndicator,View } from 'react-native';
import type { ActivityIndicatorProps } from 'react-native';
import type { Language } from './device-preferences';
import { waitingLabel } from './feedback';
import { Text } from './native-typography';

const Status=createContext({reduce:true,locale:'lo' as Language});
export function FeedbackSettings({locale,children}:PropsWithChildren<{locale:Language}>){
  const [reduce,setReduce]=useState(true);
  useEffect(()=>{
    let alive=true,eventSeen=false;
    const sub=AccessibilityInfo.addEventListener('reduceMotionChanged',value=>{eventSeen=true;setReduce(value);});
    void AccessibilityInfo.isReduceMotionEnabled().then(value=>{if(alive&&!eventSeen)setReduce(value);}).catch(()=>{});
    return ()=>{alive=false;sub.remove();};
  },[]);
  return <Status.Provider value={{locale,reduce}}>{children}</Status.Provider>;
}
export function BusyIndicator({accessibilityLabel,color,...props}:ActivityIndicatorProps){
  const {reduce,locale}=useContext(Status),label=accessibilityLabel??waitingLabel(locale);
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{busy:true}} accessibilityLiveRegion="polite">
    {reduce?<Text style={{color}}>{label}</Text>:<ActivityIndicator {...props} accessible={false} color={color}/>}
  </View>;
}
