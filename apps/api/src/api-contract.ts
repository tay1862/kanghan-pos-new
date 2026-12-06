// Build from Hono's registered handlers. An unmatched new route fails the contract check.
type Route={method:string;path:string};
type Schema=Record<string,unknown>;
type Auth='public'|'grant'|'self'|'scoped'|'edit'|'owner'|'production';
type Contract={label:string;auth:Auth;status?:200|201|101;key?:boolean;body?:Schema;query?:Record<string,Schema>;result?:Schema;actions?:string[]};
const paths:Record<string,Contract>={};
const text=(maxLength:number):Schema=>({type:'string',maxLength});
const uuid:Schema={type:'string',format:'uuid'};
const whole:Schema={type:'integer',minimum:0,maximum:Number.MAX_SAFE_INTEGER};
const version:Schema={...whole,minimum:1};
const secret=(max:number):Schema=>({...text(max),writeOnly:true});
const word=(...words:string[]):Schema=>({type:'string',enum:words});
const list=(items:Schema,minItems:number,maxItems:number):Schema=>({type:'array',items,minItems,maxItems});
const object=(properties:Record<string,Schema>,required=Object.keys(properties)):Schema=>({type:'object',properties,required,additionalProperties:false});
const pagination=(after:Schema=text(200)):Record<string,Schema>=>({after,limit:{type:'integer',minimum:1,maximum:100}});
const page=(property:string,row:Schema):Schema=>({type:'object',properties:{[property]:list(row,0,100),nextCursor:{type:['integer','string','null']}},required:[property,'nextCursor']});
const uncertainBody:Schema={type:'object',description:'Additional command fields follow the server validator; this generated version does not describe the full shape.'};
const payload=(label:string,auth:Auth,options:Omit<Contract,'label'|'auth'>={}):Contract=>({label,auth,...options});
function add(method:string,path:string,annotation:Contract){paths[`${method} /api/v1${path}`]=annotation;}
const get=(path:string,name:string,auth:Auth,options:Omit<Contract,'label'|'auth'>={})=>add('GET',path,payload(name,auth,options));
const patch=(path:string,name:string,auth:Auth,options:Omit<Contract,'label'|'auth'>={})=>add('PATCH',path,payload(name,auth,{key:true,...options}));
const post=(path:string,name:string,auth:Auth,options:Omit<Contract,'label'|'auth'>={})=>add('POST',path,payload(name,auth,{key:true,...options}));
const readTicket=object({id:uuid,ticketNo:version,position:text(80),status:text(32),version,
  createdAt:{type:'string',format:'date-time'},readyCount:whole,itemSubtotalLak:whole,
  guestCount:{type:['integer','null'],minimum:1,maximum:999},businessDayId:uuid});
const item=object({productId:text(80),quantity:{...version,maximum:30},note:text(250)},['productId','quantity']);
const units=list(object({id:uuid,expectedVersion:version}),1,25);

paths['GET /health']=payload('Worker health','public',{result:object({service:text(80),status:text(32),release:text(32)})});
post('/auth/sign-in/username','Sign in by username','public',{key:false,body:object({username:text(30),password:secret(128),rememberMe:{type:'boolean'}},['username','password'])});
post('/auth/sign-out','Revoke the current session','self',{key:false});
get('/me','Read the current identity and permitted locations','self');
get('/commands/:key','Read an existing command receipt','scoped');
get('/business-days/current','Read the open business day','edit');
post('/business-days/open','Open a business day','owner',{status:201,body:object({openingFloatLak:whole})});
get('/business-settings','Read location settings and draft branding','owner');
patch('/business-settings','Save non-fiscal receipt branding draft','owner',{body:object({expectedVersion:version,header:text(80),footer:text(120),reason:text(120)})});
get('/operations/status','Read nonfinancial operational status','owner');
get('/staff','List managed staff','owner',{query:{after:uuid}});
post('/staff','Provision a scoped staff account','owner',{status:201,body:object({username:text(30),name:text(80),password:secret(128),
  assignments:object({roles:list(word('STAFF','PRODUCTION'),1,2),stationIds:list(text(80),0,24)})})});
patch('/staff/:id','Change permissions or activation and revoke sessions','owner',{body:object({expectedVersion:version,active:{type:'boolean'},
  assignments:object({roles:list(word('STAFF','PRODUCTION'),1,2),stationIds:list(text(80),0,24)})})});
post('/staff/:id/reset-password','Reset a staff password and revoke sessions','owner',{body:object({expectedVersion:version,password:secret(128)})});
get('/stations','List authorized station metadata','scoped',{query:{after:text(80)}});
post('/stations','Create a station','owner',{status:201,body:uncertainBody});
patch('/stations/:id','Edit a station','owner',{body:uncertainBody});
get('/stations/:id/availability','Read a station menu availability','production',{query:{after:text(80)}});
get('/stations/:id/tasks','Read the station queue or history','production',{query:{...pagination(),search:text(80),
  status:word('PENDING','PREPARING','READY','CANCELLED'),window:word('all','24h','7d')}});
get('/products','List menu, price and destination previews','edit',{query:{...pagination(),search:text(80)}});
get('/catalog/products','List Owner catalog records','owner',{query:{after:text(80)}});
post('/products','Create a catalog product','owner',{status:201,body:uncertainBody});
patch('/products/:id','Edit or archive a catalog product','owner',{body:uncertainBody});
patch('/products/:id/availability','Change station-scoped availability','production',{body:object({stationId:text(80),available:{type:'boolean'},reason:text(250),expectedCatalogVersion:version})});
get('/categories','List authorized categories','scoped',{query:{after:text(80)}});
post('/categories','Create a category','owner',{status:201,body:uncertainBody});
patch('/categories/:id','Edit or archive a category','owner',{body:uncertainBody});
get('/tickets','List open tickets and pre-tax item subtotals','edit',{query:{...pagination(whole),search:text(80),view:word('ALL','READY','BILL_REQUESTED')},result:page('tickets',readTicket)});
get('/tickets/:id','Read ticket and per-portion history','edit');
post('/tickets','Open an offline-compatible ticket','edit',{status:201,body:object({clientTicketId:uuid,position:text(80),guestCount:{...version,maximum:999},
  note:text(250),confirmDuplicate:{type:'boolean'},expectedBusinessDayId:uuid},['clientTicketId','position'])});
post('/tickets/:id/:action','Move a ticket or request a bill','edit',{actions:['move','request-bill'],body:{oneOf:[
  object({expectedVersion:version,position:text(80)}),object({expectedVersion:version}),
]}});
post('/tickets/:id/orders','Commit a new order batch','edit',{status:201,body:object({catalogVersion:version,items:list(item,1,12)})});
post('/tickets/merge','Merge eligible unpaid tickets','edit',{body:object({sourceId:uuid,targetId:uuid,sourceVersion:version,targetVersion:version})});
post('/order-items/:id/void','Void pending eligible portions','edit',{body:object({units,reason:text(250)})});
post('/production/units/:id/:action','Start or mark one portion Ready','production',{actions:['start','ready'],body:object({expectedVersion:version})});
post('/production/units/bulk','Start or mark selected portions Ready','production',{body:object({action:word('START','READY'),units})});
get('/production/units/:id/reroute-options','Inspect configured alternative stations','owner');
post('/production/units/:id/reroute','Move a pending portion to a supported station','owner',{body:object({targetStation:text(80),reason:text(250),expectedVersion:version})});
get('/sync/snapshot','Read role-filtered sync snapshot','scoped');
get('/sync/events','Read scoped changes since cursor','scoped',{query:pagination(whole)});
get('/notifications','List the authenticated recipient inbox','scoped',{query:{...pagination(whole),unread:word('0','1')}});
get('/notifications/:id','Read authorized notification context','scoped');
patch('/notifications/:id/read','Acknowledge a notification as read','scoped',{key:false});
post('/realtime/grant','Mint an ephemeral one-use websocket grant','scoped',{status:201,key:false});
get('/realtime','Upgrade to a grant-scoped notification websocket','grant',{status:101});
post('/devices','Register own opted-in push device','scoped',{status:201,key:false,
  body:object({installationId:uuid,platform:word('ios','android'),locale:word('lo','th','en'),token:secret(220)})});
add('DELETE','/devices/:id',payload('Unregister own device or revoke a device as its location Owner','scoped'));

const methods=new Set(['GET','POST','PATCH','DELETE']);
const errors={description:'Request rejected; consult the returned code. Auth transport failures may use the auth provider format.',
  content:{'application/json':{schema:object({error:object({code:text(80)}),requestId:uuid})}}};
const allowedRoles:Partial<Record<Auth,string[]>>={
  owner:['OWNER'],edit:['OWNER','STAFF'],production:['OWNER','PRODUCTION'],
};
type Parameter={in:'path'|'query'|'header';name:string;required:boolean;schema:Schema};
type Operation={operationId:string;summary:string;security:Record<string,string[]>[];parameters:Parameter[];
  responses:Record<string,object>;requestBody?:object;'x-role-allowlist'?:string[]};
export function generateContract(registered:readonly Route[]){
  const seen=new Set<string>();
  const result:Record<string,Record<string,Operation>>={};
  for(const {method,path} of registered){
    if(!methods.has(method)||!(path==='/health'||path.startsWith('/api/v1/')))continue;
    const key=`${method} ${path}`;
    if(seen.has(key))continue;
    seen.add(key);
    const annotation=paths[key];
    if(!annotation)throw new Error(`Registered route is missing from contract: ${key}`);
    const params:Parameter[]=[];
    const route=path.replace(/:([a-zA-Z0-9_-]+)/g,(_,name:string)=>{
      params.push({in:'path',name,required:true,schema:name==='action'&&annotation.actions?word(...annotation.actions):text(128)});
      return `{${name}}`;
    });
    if(!['public','grant','self'].includes(annotation.auth))params.push({in:'header',name:'X-Location-Id',required:true,schema:text(80)});
    if(method!=='GET')params.push({in:'header',name:'Origin',required:true,schema:{type:'string',format:'uri'}});
    if(annotation.key)params.push({in:'header',name:'Idempotency-Key',required:true,schema:uuid});
    for(const [name,schema] of Object.entries(annotation.query??{}))params.push({in:'query',name,required:false,schema});
    const statusCode=annotation.status??200;
    const bare=path==='/health'||path.startsWith('/api/v1/auth/');
    const responseSchema=annotation.result??{type:'object'};
    const success=statusCode===101?{description:'WebSocket upgrade; fixed refresh/revoked signals only.'}:{
      description:'Successful response',
      ...(path==='/api/v1/auth/sign-in/username'?{headers:{'set-auth-token':{description:'Signed session token; store securely.',schema:{type:'string'}}}}:{}),
      content:{'application/json':{schema:bare?responseSchema:object({data:responseSchema,requestId:uuid})}},
    };
    const security:Record<string,string[]>[]=annotation.auth==='public'?[]:[annotation.auth==='grant'?{realtimeGrant:[]}:{bearerAuth:[]}];
    result[route]??={};
    result[route][method.toLowerCase()]={
      operationId:`${method.toLowerCase()}_${path.replace(/[^a-z0-9]+/gi,'_').replace(/^_|_$/g,'')}`,
      summary:annotation.label,security,parameters:params,responses:{[statusCode]:success,default:errors},
      ...(annotation.body?{requestBody:{required:true,content:{'application/json':{schema:annotation.body}}}}:{}),
      ...(allowedRoles[annotation.auth]?{'x-role-allowlist':allowedRoles[annotation.auth]}:{}),
    };
  }
  const stale=Object.keys(paths).filter(key=>!seen.has(key));
  if(stale.length)throw new Error(`Stale contract routes: ${stale.join(', ')}`);
  return {
    openapi:'3.1.0',info:{title:'Kanghan POS implemented API surface',version:'0.0.0',
      description:'Generated path inventory with scoped authorization and selected schemas. Does not imply staging deployment or production acceptance.'},
    components:{securitySchemes:{bearerAuth:{type:'http',scheme:'bearer'},
      realtimeGrant:{type:'apiKey',name:'Sec-WebSocket-Protocol',in:'header',description:'The fixed protocol and a one-use grant obtained through /api/v1/realtime/grant'}}},
    paths:result,
  };
}
