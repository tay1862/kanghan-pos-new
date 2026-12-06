export type Language='lo'|'th'|'en';
export type ThemeMode='system'|'light'|'dark';
export type DevicePreferences={locale:Language;theme:ThemeMode};
export const defaultDevicePreferences:DevicePreferences={locale:'lo',theme:'system'};

export function readDevicePreferences(raw:string|null):DevicePreferences{
  if(!raw)return defaultDevicePreferences;
  try{
    const data=JSON.parse(raw) as Partial<DevicePreferences>|null;
    return {
      locale:data?.locale==='th'||data?.locale==='en'?data.locale:'lo',
      theme:data?.theme==='dark'||data?.theme==='light'?data.theme:'system',
    };
  }catch{return defaultDevicePreferences;}
}
