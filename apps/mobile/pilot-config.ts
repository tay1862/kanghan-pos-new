import { apiOrigin } from './api';
import { validProjectId } from './push-notice';

type App={expo?:{ios?:{bundleIdentifier?:string};android?:{package?:string};plugins?:unknown[]}};
type EAS={build?:Record<string,{distribution?:string;environment?:string;developmentClient?:boolean;android?:{buildType?:string}}>;submit?:unknown};
type Preview={api?:string;expected?:string;projectId?:string;pushRequired?:boolean};
/** Local release-safety checks; no signing, deployment, or network access. */
export function verifyPilot(app:App,eas:EAS,config:Preview):string[]{
  const reasons:string[]=[];
  const expo=app.expo;
  const bundle=expo?.ios?.bundleIdentifier,apk=expo?.android?.package;
  if(!bundle?.endsWith('.preview')||!apk?.endsWith('.preview'))reasons.push('Preview build needs distinct .preview bundle and package IDs.');
  const plugins=expo?.plugins?.map(p=>Array.isArray(p)?p[0]:p)??[];
  if(!plugins.includes('expo-notifications')||!plugins.includes('expo-secure-store'))
    reasons.push('Preview native notification and secure storage plugins must be configured.');
  const pilot=eas.build?.pilot,dev=eas.build?.development,store=eas.build?.['pilot-ios-testflight'];
  if(pilot?.distribution!=='internal'||pilot.environment!=='preview'||pilot.android?.buildType!=='apk'||dev?.developmentClient!==true||
     store?.distribution!=='store'||store.environment!=='preview'||eas.submit!==undefined)
    reasons.push('Expected guarded preview build profiles with no automated store submission.');
  const actual=apiOrigin(config.api),expected=apiOrigin(config.expected);
  if(!actual||!expected||actual!==expected)
    reasons.push('The bare HTTPS API origin must match the separately approved pilot origin.');
  else if(!/(?:^|[.-])staging(?:[.-]|$)/i.test(new URL(actual).hostname))
    reasons.push('The pilot build requires an explicitly named staging host.');
  if(config.pushRequired&&!validProjectId(config.projectId))reasons.push('Push UAT requires the approved staging EAS project ID.');
  return reasons;
}
