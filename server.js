const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {DatabaseSync}=require('node:sqlite');
// Load .env automatically for local deployments. Real process environment variables take precedence.
(function loadEnvFile(){
 const file=path.join(__dirname,'.env');
 if(!fs.existsSync(file))return;
 for(const line of fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/)){
  const match=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if(!match||process.env[match[1]]!==undefined)continue;
  let value=match[2].trim();
  if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);
  else value=value.replace(/\s+#.*$/,'').trim();
  process.env[match[1]]=value;
 }
})();
const ROOT=__dirname,PORT=Number(process.env.PORT)||3000,DATA=process.env.DATA_DIR||path.join(ROOT,'data');
const DB=path.join(DATA,'rioux.sqlite'),LEGACY_DB=path.join(DATA,'db.json'),sessions=new Map(),clientSessions=new Map(),loginAttempts=new Map(),clientLoginAttempts=new Map(),publicApiAttempts=new Map();
let sqlite=null;
const tokenHash=token=>crypto.createHash('sha256').update(String(token)).digest('hex');
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.webmanifest':'application/manifest+json; charset=utf-8'};
function defaultState(){return {orders:[],tickets:[],portfolio:[],prices:[],messages:[],settings:{},audit:[],clients:[],invoices:[],payments:[],projects:[],adminSessions:[],clientSessions:[]}}
function database(){
 if(sqlite)return sqlite;
 fs.mkdirSync(DATA,{recursive:true});
 sqlite=new DatabaseSync(DB);
 sqlite.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS app_state (id INTEGER PRIMARY KEY CHECK (id=1), payload TEXT NOT NULL, updated_at TEXT NOT NULL);');
 const row=sqlite.prepare('SELECT payload FROM app_state WHERE id=1').get();
 if(!row){let initial=defaultState();if(fs.existsSync(LEGACY_DB)){try{initial={...initial,...JSON.parse(fs.readFileSync(LEGACY_DB,'utf8'))};const backup=LEGACY_DB+'.migrated.bak';if(!fs.existsSync(backup))fs.copyFileSync(LEGACY_DB,backup);console.log('Migrated legacy db.json into SQLite.')}catch(e){console.error('Legacy database migration failed:',e.message);throw e;}}sqlite.prepare('INSERT INTO app_state(id,payload,updated_at) VALUES(1,?,?)').run(JSON.stringify(initial),new Date().toISOString());}
 return sqlite;
}
function db(){
 const row=database().prepare('SELECT payload FROM app_state WHERE id=1').get();
 const x=JSON.parse(row.payload),d={...defaultState(),...x};
 for(const k of ['orders','tickets','portfolio','prices','messages','audit','clients','invoices','payments','projects','adminSessions','clientSessions'])if(!Array.isArray(d[k]))d[k]=[];
 let changed=false;for(const o of d.orders){if(o.status==='received'){o.status='review';o.statusLabel='قيد المراجعة';changed=true;}}
 if(changed)save(d);return d;
}
function save(x){
 fs.mkdirSync(DATA,{recursive:true});const sql=database();
 if(fs.existsSync(DB)){try{fs.copyFileSync(DB,DB+'.bak')}catch(e){console.error('SQLite backup warning:',e.message)}}
 const statement=sql.prepare('INSERT INTO app_state(id,payload,updated_at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at');
 sql.exec('BEGIN IMMEDIATE');try{statement.run(JSON.stringify(x),new Date().toISOString());sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}
}
function audit(d,action,detail){d.audit.unshift({id:crypto.randomUUID(),action:clean(action,80),detail:clean(detail,300),at:new Date().toISOString()});d.audit=d.audit.slice(0,200);}
function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()'});res.end(JSON.stringify(data));}
function cookie(req,name='rx_admin'){return (req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);}
function clientAuth(req){const token=cookie(req,'rx_client');if(!token)return null;const d=db(),hash=tokenHash(token),record=d.clientSessions.find(x=>x.tokenHash===hash&&x.expires>Date.now());return record?.clientId||null;}
function email(v){return clean(v,180).toLowerCase()}
function passwordHash(password,salt=crypto.randomBytes(16).toString('hex')){return {salt,hash:crypto.scryptSync(String(password),salt,64).toString('hex')}}
function verifyPassword(password,user){try{return safeEqual(passwordHash(password,user.salt).hash,user.passwordHash)}catch{return false}}
function setClientCookie(res,token,req){res.setHeader('Set-Cookie',`rx_client=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${req.socket.encrypted||req.headers['x-forwarded-proto']==='https'?'; Secure':''}`)}
function clientOnly(req,res){const id=clientAuth(req);if(!id){send(res,401,{error:'سجّل الدخول إلى حسابك أولاً'});return null;}return id;}
function auth(req){const token=cookie(req);if(!token)return false;const d=db(),hash=tokenHash(token);return d.adminSessions.some(x=>x.tokenHash===hash&&x.expires>Date.now());}
function read(req){return new Promise((resolve,reject)=>{let s='',settled=false;req.on('data',c=>{if(settled)return;s+=c;if(s.length>30000){settled=true;reject(Error('large'));req.destroy();}});req.on('end',()=>{if(settled)return;try{settled=true;resolve(JSON.parse(s||'{}'))}catch{settled=true;reject(Error('json'))}});req.on('error',e=>{if(!settled){settled=true;reject(e)}})});}
function clean(v,n=3000){return String(v??'').trim().slice(0,n)}
function safeEqual(a,b){const x=Buffer.from(String(a)),y=Buffer.from(String(b));return x.length===y.length&&crypto.timingSafeEqual(x,y)}
function adminOnly(req,res){if(!auth(req)){send(res,401,{error:'يلزم تسجيل دخول الإدارة'});return false}return true}
function rateLimited(req,key,limit=20,windowMs=60000){const ip=req.socket.remoteAddress||'unknown',now=Date.now(),k=key+':'+ip,a=publicApiAttempts.get(k)||{count:0,until:now+windowMs};if(a.until<=now){a.count=0;a.until=now+windowMs;}a.count++;publicApiAttempts.set(k,a);if(publicApiAttempts.size>2000){for(const [id,v] of publicApiAttempts)if(v.until<=now)publicApiAttempts.delete(id);}return a.count>limit;}
const server=http.createServer(async(req,res)=>{
 let u;try{u=new URL(req.url,'http://localhost')}catch{return send(res,400,{error:'طلب غير صالح'})}
 const p=u.pathname;
 try{
  if(req.method==='POST'&&p==='/api/admin/login'){
   const ip=req.socket.remoteAddress||'unknown',now=Date.now(),attempt=loginAttempts.get(ip)||{count:0,until:0};if(attempt.until>now&&attempt.count>=8)return send(res,429,{error:'محاولات كثيرة. انتظر 15 دقيقة ثم حاول مجدداً.'});if(attempt.until<=now){attempt.count=0;attempt.until=now+15*60*1000;}const b=await read(req),user=(process.env.ADMIN_USERNAME||'riouxrioux').trim(),pass=process.env.ADMIN_PASSWORD||'';
   if(!pass){return send(res,503,{error:'اضبط ADMIN_PASSWORD في إعدادات الاستضافة أولاً.'})}
   if(!safeEqual(clean(b.username,100),user)||!safeEqual(String(b.password??''),pass)){attempt.count++;loginAttempts.set(ip,attempt);return send(res,401,{error:'اسم المستخدم أو كلمة المرور غير صحيحة'});}loginAttempts.delete(ip);
   const token=crypto.randomBytes(32).toString('hex'),expires=Date.now()+12*60*60*1000;const sd=db();sd.adminSessions=sd.adminSessions.filter(x=>x.expires>Date.now());sd.adminSessions.push({tokenHash:tokenHash(token),expires,createdAt:new Date().toISOString()});save(sd);sessions.set(token,expires);
   res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':`rx_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${req.socket.encrypted||req.headers['x-forwarded-proto']==='https'?'; Secure':''}`,'Cache-Control':'no-store'});return res.end(JSON.stringify({ok:true}));
  }
  if(p==='/api/admin/logout'&&req.method==='POST'){const t=cookie(req);if(t){sessions.delete(t);const d=db();d.adminSessions=d.adminSessions.filter(x=>x.tokenHash!==tokenHash(t));save(d);}res.writeHead(200,{'Set-Cookie':'rx_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0','Content-Type':'application/json'});return res.end('{"ok":true}')}
  if(p==='/api/admin/session'&&req.method==='GET')return send(res,auth(req)?200:401,{authenticated:auth(req)});
  if(req.method==='POST'&&p==='/api/client/register'){
   if(rateLimited(req,'client-register',5,10*60*1000))return send(res,429,{error:'محاولات تسجيل كثيرة. حاول بعد قليل.'});
   const b=await read(req),mail=email(b.email),name=clean(b.name,120),password=String(b.password||'');
   if(!name||!/^\S+@\S+\.\S+$/.test(mail)||password.length<8)return send(res,400,{error:'أدخل الاسم وبريداً صحيحاً وكلمة مرور من 8 أحرف على الأقل'});
   const d=db();if(d.clients.some(c=>c.email===mail))return send(res,409,{error:'هذا البريد مسجل من قبل'});
   const h=passwordHash(password),client={id:crypto.randomUUID(),name,email:mail,passwordHash:h.hash,salt:h.salt,createdAt:new Date().toISOString()};d.clients.push(client);save(d);
   const token=crypto.randomBytes(32).toString('hex'),expires=Date.now()+30*86400000;d.clientSessions=d.clientSessions.filter(x=>x.expires>Date.now());d.clientSessions.push({tokenHash:tokenHash(token),clientId:client.id,expires,createdAt:new Date().toISOString()});save(d);clientSessions.set(token,{clientId:client.id,expires});setClientCookie(res,token,req);return send(res,201,{ok:true,client:{name,email:mail}});
  }
  if(req.method==='POST'&&p==='/api/client/login'){
   const ip=req.socket.remoteAddress||'unknown',now=Date.now(),a=clientLoginAttempts.get(ip)||{count:0,until:0};if(a.until>now&&a.count>=10)return send(res,429,{error:'محاولات كثيرة. حاول بعد 15 دقيقة.'});if(a.until<=now){a.count=0;a.until=now+15*60*1000;}const b=await read(req),mail=email(b.email),d=db(),c=d.clients.find(x=>x.email===mail);
   if(!c||!verifyPassword(String(b.password||''),c)){a.count++;clientLoginAttempts.set(ip,a);return send(res,401,{error:'البريد أو كلمة المرور غير صحيحين'});}clientLoginAttempts.delete(ip);
   const token=crypto.randomBytes(32).toString('hex'),expires=Date.now()+30*86400000;d.clientSessions=d.clientSessions.filter(x=>x.expires>Date.now());d.clientSessions.push({tokenHash:tokenHash(token),clientId:c.id,expires,createdAt:new Date().toISOString()});save(d);clientSessions.set(token,{clientId:c.id,expires});setClientCookie(res,token,req);return send(res,200,{ok:true,client:{name:c.name,email:c.email}});
  }
  if(req.method==='POST'&&p==='/api/client/logout'){const t=cookie(req,'rx_client');if(t){clientSessions.delete(t);const d=db();d.clientSessions=d.clientSessions.filter(x=>x.tokenHash!==tokenHash(t));save(d);}res.setHeader('Set-Cookie','rx_client=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');return send(res,200,{ok:true});}
  if(req.method==='GET'&&p==='/api/client/session'){const id=clientAuth(req);if(!id)return send(res,401,{authenticated:false});const c=db().clients.find(x=>x.id===id);return c?send(res,200,{authenticated:true,client:{name:c.name,email:c.email}}):send(res,401,{authenticated:false});}
  if(req.method==='GET'&&p==='/api/client/dashboard'){
   const id=clientOnly(req,res);if(!id)return;const d=db(),c=d.clients.find(x=>x.id===id);if(!c)return send(res,401,{error:'الحساب غير موجود'});
   const projects=d.projects.filter(x=>x.clientId===id).map(({clientId,...x})=>x),orders=d.orders.filter(o=>o.clientId===id).map(({adminNote,...o})=>o),invoices=d.invoices.filter(x=>x.clientId===id).map(({clientId,...x})=>({...x,remainingAmount:Math.max(0,Number(x.amount)-d.payments.filter(p=>p.invoiceId===x.id&&['approved','pending'].includes(p.status)).reduce((sum,p)=>sum+Number(p.amount),0))})),payments=d.payments.filter(x=>x.clientId===id).map(({clientId,...x})=>({...x,currency:d.invoices.find(i=>i.id===x.invoiceId)?.currency||'DZD'}));
   return send(res,200,{client:{name:c.name,email:c.email},orders,invoices,payments,projects});
  }
  if(req.method==='POST'&&p==='/api/client/payments'){
   const id=clientOnly(req,res);if(!id)return;const b=await read(req),d=db(),inv=d.invoices.find(x=>x.id===b.invoiceId&&x.clientId===id);
   if(!inv)return send(res,404,{error:'الفاتورة غير موجودة'});if(!['unpaid','partial'].includes(inv.status))return send(res,409,{error:'هذه الفاتورة لا تقبل دفعة جديدة'});
   const amount=Number(b.amount),method=clean(b.method,40),reference=clean(b.reference,100),reserved=d.payments.filter(x=>x.invoiceId===inv.id&&['approved','pending'].includes(x.status)).reduce((a,x)=>a+Number(x.amount),0),remaining=Math.max(0,Number(inv.amount)-reserved);if(!Number.isFinite(amount)||amount<=0||amount>remaining)return send(res,400,{error:'قيمة الدفعة تتجاوز المبلغ المتبقي ('+remaining+')'});if(!reference)return send(res,400,{error:'أدخل مرجع التحويل أو ملاحظة الدفع'});
   const payment={id:crypto.randomUUID(),invoiceId:inv.id,clientId:id,amount,method:method||'تحويل يدوي',reference,status:'pending',createdAt:new Date().toISOString()};d.payments.push(payment);audit(d,'إشعار دفع جديد',inv.number);save(d);return send(res,201,{ok:true,id:payment.id,status:'pending'});
  }
  if(req.method==='POST'&&p==='/api/assistant/chat'){
   if(rateLimited(req,'assistant',18,60000))return send(res,429,{error:'وصلت للحد المؤقت من الرسائل. انتظر دقيقة ثم حاول مجدداً.'});
   const b=await read(req),message=clean(b.message,2000);if(!message)return send(res,400,{error:'اكتب سؤالك أولاً'});
   const d=db(),context={site:d.settings?.siteName||'RIOUX DEVELOPER',services:['تصميم وتطوير المواقع','المتاجر الإلكترونية','Discord Bots والسيرفرات','التصميم والهوية البصرية','الصيانة وربط API'],prices:d.prices||[],contact:{email:d.settings?.email||'riouxsf@gmail.com',phone:d.settings?.phone||'',whatsapp:d.settings?.whatsapp||'213551313599'},faq:'يتم تحديد السعر والمدة بعد فهم تفاصيل المشروع. يمكن إرسال طلب من قسم اطلب خدمتك أو فتح تذكرة دعم.'};
   const history=Array.isArray(b.history)?b.history.slice(-8).map(x=>({role:x.role==='assistant'?'assistant':'user',content:clean(x.content,1500)})):[];
   if(process.env.AI_API_KEY){try{const base=(process.env.AI_BASE_URL||'https://api.openai.com/v1').replace(/\/$/,'');const rr=await fetch(base+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+process.env.AI_API_KEY},signal:AbortSignal.timeout(20000),body:JSON.stringify({model:process.env.AI_MODEL||'gpt-4o-mini',messages:[{role:'system',content:'أنت مساعد RIOUX للموقع. أجب بالعربية الجزائرية أو لغة العميل. اعتمد فقط على سياق الموقع التالي ولا تخترع أسعاراً أو وعوداً. عند عدم توفر معلومة اطلب منه التواصل مع الإدارة. سياق الموقع: '+JSON.stringify(context)},...history,{role:'user',content:message}],temperature:0.5})});const out=await rr.json().catch(()=>({}));if(!rr.ok)throw Error(out.error?.message||('Provider HTTP '+rr.status));const answer=clean(out.choices?.[0]?.message?.content,4000);if(answer)return send(res,200,{answer,mode:'ai'});throw Error('مزود AI لم يرجع إجابة صالحة');}catch(e){console.error('AI provider error:',e.message)}}
   const q=message.toLowerCase();let answer='أهلاً بك في RIOUX! نقدر نعاونك في خدمات تطوير المواقع، المتاجر، بوتات Discord والتصميم. احكيلي على المشروع والنتيجة اللي حاب توصل لها.';
   if(/سعر|ثمن|تكلف|price|prix/.test(q))answer='الأسعار تختلف حسب حجم المشروع والخصائص المطلوبة. نقدروا نجهزوا لك عرض سعر بعد ما تشرحلي نوع المشروع والوظائف اللي تحتاجها. الأسعار المنشورة في قسم «الأسعار والخدمات» هي المرجع الحالي.';
   else if(/طلب|نطلب|commande|order/.test(q))answer='باش تطلب خدمة، استعمل قسم «اطلب خدمتك» واملأ الاسم ورقم الهاتف والبريد والخدمة والتفاصيل. راح تحصل على رقم تتبع لطلبك.';
   else if(/تتبع|حالة|track/.test(q))answer='تقدر تتبع طلبك من قسم «تتبّع طلبك» باستعمال رقم RX اللي تحصلت عليه بعد إرسال الطلب. وإذا عندك حساب، تقدر تشوف كل طلباتك في لوحة العميل.';
   else if(/دفع|فاتورة|payment|payer/.test(q))answer='مركز الدفع يعرض الفواتير التي تصدرها الإدارة لحسابك. تقدر ترسل إشعار بالدفع مع مرجع التحويل، وبعدها الإدارة تؤكد العملية يدوياً. لا تدخل بيانات بطاقتك هنا.';
   else if(/اتصال|تواصل|واتساب|contact/.test(q))answer='تقدر تتواصل مع RIOUX عبر البريد '+context.contact.email+(context.contact.whatsapp?' أو WhatsApp على الرقم '+context.contact.whatsapp:'')+'. كما يمكنك فتح تذكرة من قسم الدعم.';
   return send(res,200,{answer,mode:'site'});
  }
  if(req.method==='GET'&&p==='/api/public/status'){return send(res,200,{ok:true,version:'23.7.0',aiAvailable:!!process.env.AI_API_KEY,features:{clientPortal:true,manualInvoices:true,orderTracking:true,portfolio:true,threeDShowcase:true,pwa:true,projectManagement:true,persistentSessions:true,automaticBackups:true,sqliteStorage:true,adminAudit:true,clientInvoices:true,manualPaymentReview:true,multiCurrency:true,rateLimiting:true,securityHeaders:true,movingMauveTheme:true}})}
  if(req.method==='GET'&&p==='/api/public/site'){const d=db();return send(res,200,{prices:d.prices,settings:{siteName:d.settings?.siteName||'',announcement:d.settings?.announcement||'',phone:d.settings?.phone||'',email:d.settings?.email||'',whatsapp:d.settings?.whatsapp||'',maintenance:!!d.settings?.maintenance}})}
  if(p.startsWith('/api/admin/')){
   if(!adminOnly(req,res))return;
   const d=db();
   if(req.method==='GET'&&p==='/api/admin/data'){const safe={...d,adminSessions:undefined,clientSessions:undefined,clients:d.clients.map(({passwordHash,salt,...c})=>c)};return send(res,200,safe);}
   if(req.method==='PATCH'&&p==='/api/admin/orders'){
    const b=await read(req),o=d.orders.find(x=>x.reference===clean(b.reference,40));if(!o)return send(res,404,{error:'الطلب غير موجود'});
    const states={received:'تم استلام الطلب',review:'قيد المراجعة',working:'قيد التنفيذ',waiting:'بانتظار ردك',done:'مكتمل',cancelled:'ملغي'};
    if(!states[b.status])return send(res,400,{error:'حالة غير صالحة'});
    o.status=b.status;o.statusLabel=states[b.status];o.updatedAt=new Date().toISOString();audit(d,'تحديث حالة طلب',o.reference+' ← '+o.statusLabel);save(d);return send(res,200,{ok:true});
   }
   if(req.method==='POST'&&p==='/api/admin/portfolio'){const b=await read(req),image=clean(b.image,500);if(!clean(b.title,120))return send(res,400,{error:'عنوان المشروع مطلوب'});if(image){try{const parsed=new URL(image);if(!['http:','https:'].includes(parsed.protocol))throw Error('protocol')}catch{return send(res,400,{error:'رابط الصورة يجب أن يبدأ بـ http أو https'})}}d.portfolio.push({id:crypto.randomUUID(),title:clean(b.title,120),category:clean(b.category,80),description:clean(b.description,500),image,createdAt:new Date().toISOString()});audit(d,'إضافة عمل',b.title);save(d);return send(res,201,{ok:true})}
   if(req.method==='DELETE'&&p==='/api/admin/portfolio'){const id=u.searchParams.get('id');d.portfolio=d.portfolio.filter(x=>x.id!==id);save(d);return send(res,200,{ok:true})}
   if(req.method==='PATCH'&&p==='/api/admin/prices'){const b=await read(req);d.prices=Array.isArray(b.prices)?b.prices.slice(0,100).map(x=>({service:clean(x.service,150),price:clean(x.price,100),note:clean(x.note,250)})):[];save(d);return send(res,200,{ok:true})}
   if(req.method==='PATCH'&&p==='/api/admin/tickets'){const b=await read(req),t=d.tickets.find(x=>x.id===b.id);if(!t)return send(res,404,{error:'التذكرة غير موجودة'});if(!['open','in_progress','closed'].includes(b.status))return send(res,400,{error:'حالة التذكرة غير صالحة'});t.status=b.status;t.updatedAt=new Date().toISOString();audit(d,'تحديث تذكرة',t.subject||t.id);save(d);return send(res,200,{ok:true})}
   if(req.method==='PATCH'&&p==='/api/admin/settings'){const b=await read(req);d.settings={siteName:clean(b.siteName,100),phone:clean(b.phone,40),email:clean(b.email,150),whatsapp:clean(b.whatsapp,40),announcement:clean(b.announcement,300),maintenance:!!b.maintenance};audit(d,'تحديث إعدادات الموقع','تم حفظ الإعدادات العامة');save(d);return send(res,200,{ok:true})}
   if(req.method==='PATCH'&&p==='/api/admin/orders/note'){const b=await read(req),o=d.orders.find(x=>x.reference===clean(b.reference,40));if(!o)return send(res,404,{error:'الطلب غير موجود'});o.adminNote=clean(b.note,1500);o.updatedAt=new Date().toISOString();audit(d,'إضافة ملاحظة لطلب',o.reference);save(d);return send(res,200,{ok:true})}
   if(req.method==='DELETE'&&p==='/api/admin/orders'){const ref=clean(u.searchParams.get('reference'),40),n=d.orders.length;d.orders=d.orders.filter(x=>x.reference!==ref);if(n===d.orders.length)return send(res,404,{error:'الطلب غير موجود'});audit(d,'حذف طلب',ref);save(d);return send(res,200,{ok:true})}
   if(req.method==='DELETE'&&p==='/api/admin/tickets'){const id=clean(u.searchParams.get('id'),80),n=d.tickets.length;d.tickets=d.tickets.filter(x=>x.id!==id);if(n===d.tickets.length)return send(res,404,{error:'التذكرة غير موجودة'});audit(d,'حذف تذكرة',id);save(d);return send(res,200,{ok:true})}
   if(req.method==='POST'&&p==='/api/admin/projects'){
    const b=await read(req),mail=email(b.email),client=d.clients.find(x=>x.email===mail),title=clean(b.title,140);
    if(!title)return send(res,400,{error:'عنوان المشروع مطلوب'});if(!client)return send(res,404,{error:'لا يوجد حساب عميل بهذا البريد'});
    const project={id:crypto.randomUUID(),clientId:client.id,title,description:clean(b.description,1200),status:['planning','in_progress','review','completed','paused'].includes(b.status)?b.status:'planning',progress:Math.max(0,Math.min(100,Number(b.progress)||0)),dueDate:clean(b.dueDate,20),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};d.projects.push(project);audit(d,'إنشاء مشروع',title+' · '+client.email);save(d);return send(res,201,{ok:true,project:{...project,clientId:undefined}});
   }
   if(req.method==='PATCH'&&p==='/api/admin/projects'){
    const b=await read(req),project=d.projects.find(x=>x.id===b.id);if(!project)return send(res,404,{error:'المشروع غير موجود'});
    if(b.title!==undefined)project.title=clean(b.title,140);if(b.description!==undefined)project.description=clean(b.description,1200);if(b.status!==undefined){if(!['planning','in_progress','review','completed','paused'].includes(b.status))return send(res,400,{error:'حالة المشروع غير صالحة'});project.status=b.status;}if(b.progress!==undefined){const n=Number(b.progress);if(!Number.isFinite(n)||n<0||n>100)return send(res,400,{error:'نسبة التقدم يجب أن تكون بين 0 و100'});project.progress=n;}if(b.dueDate!==undefined)project.dueDate=clean(b.dueDate,20);project.updatedAt=new Date().toISOString();audit(d,'تحديث مشروع',project.title);save(d);return send(res,200,{ok:true});
   }
   if(req.method==='DELETE'&&p==='/api/admin/projects'){const id=clean(u.searchParams.get('id'),80),n=d.projects.length;d.projects=d.projects.filter(x=>x.id!==id);if(n===d.projects.length)return send(res,404,{error:'المشروع غير موجود'});audit(d,'حذف مشروع',id);save(d);return send(res,200,{ok:true});}
   if(req.method==='POST'&&p==='/api/admin/invoices'){
    const b=await read(req),mail=email(b.email),client=d.clients.find(x=>x.email===mail),amount=Number(b.amount);
    if(!client)return send(res,404,{error:'لا يوجد حساب عميل بهذا البريد'});if(!Number.isFinite(amount)||amount<=0||amount>1000000000)return send(res,400,{error:'قيمة الفاتورة غير صالحة'});if(!['DZD','EUR','USD'].includes(clean(b.currency,8)||'DZD'))return send(res,400,{error:'عملة غير مدعومة'});
    const inv={id:crypto.randomUUID(),number:'INV-'+crypto.randomBytes(4).toString('hex').toUpperCase(),clientId:client.id,amount,currency:clean(b.currency,8)||'DZD',description:clean(b.description,500),status:'unpaid',dueDate:clean(b.dueDate,20),createdAt:new Date().toISOString()};d.invoices.push(inv);audit(d,'إنشاء فاتورة',inv.number+' · '+client.email);save(d);return send(res,201,{ok:true,invoice:inv});
   }
   if(req.method==='PATCH'&&p==='/api/admin/payments'){
    const b=await read(req),pay=d.payments.find(x=>x.id===b.id);if(!pay)return send(res,404,{error:'إشعار الدفع غير موجود'});if(!['approved','rejected'].includes(b.status))return send(res,400,{error:'حالة غير صالحة'});if(pay.status!=='pending')return send(res,409,{error:'تمت مراجعة إشعار الدفع مسبقاً'});pay.status=b.status;pay.reviewedAt=new Date().toISOString();const inv=d.invoices.find(x=>x.id===pay.invoiceId);if(inv&&b.status==='approved'){const approved=d.payments.filter(x=>x.invoiceId===inv.id&&x.status==='approved').reduce((a,x)=>a+Number(x.amount),0);inv.status=approved>=Number(inv.amount)?'paid':'partial';}audit(d,'مراجعة دفعة',pay.id+' · '+pay.status);save(d);return send(res,200,{ok:true});
   }
   return send(res,404,{error:'مسار غير موجود'});
  }
  if(req.method==='POST'&&p==='/api/orders'){
   if(rateLimited(req,'orders',8,10*60*1000))return send(res,429,{error:'تم إرسال عدة طلبات من نفس الاتصال. حاول بعد قليل.'});
   const b=await read(req);for(const k of ['name','phone','service'])if(!clean(b[k],300))return send(res,400,{error:'يرجى ملء المعلومات الأساسية'});
   const d=db(),reference='RX-'+crypto.randomBytes(4).toString('hex').toUpperCase(),now=new Date().toISOString();
   const cid=clientAuth(req),loggedClient=cid?d.clients.find(c=>c.id===cid):null,mail=email(loggedClient?.email||b.email||'');if(cid&&b.email&&email(b.email)!==loggedClient?.email)return send(res,403,{error:'استعمل البريد المرتبط بحسابك'});const client=loggedClient;if(mail&&!/^\S+@\S+\.\S+$/.test(mail))return send(res,400,{error:'البريد الإلكتروني غير صالح'});d.orders.push({reference,clientId:client?.id||null,email:mail,name:clean(b.name,120),phone:clean(b.phone,40),service:clean(b.service,160),details:clean(b.details,4000),budget:clean(b.budget,100),status:'review',statusLabel:'قيد المراجعة',createdAt:now,updatedAt:now});
   save(d);return send(res,201,{reference,statusLabel:'قيد المراجعة'});
  }
  if(req.method==='GET'&&p==='/api/track'){
   const ref=clean(u.searchParams.get('ref'),40).toUpperCase(),o=db().orders.find(x=>x.reference===ref);
   if(!o)return send(res,404,{error:'لم يتم العثور على الطلب. تحقق من رقم التتبع.'});
   return send(res,200,{reference:o.reference,status:o.status,statusLabel:o.statusLabel,updatedAt:new Date(o.updatedAt).toLocaleString('ar-DZ')});
  }
  if(req.method==='POST'&&p==='/api/tickets'){
   if(rateLimited(req,'tickets',6,10*60*1000))return send(res,429,{error:'تم إرسال عدة تذاكر من نفس الاتصال. حاول بعد قليل.'});
   const b=await read(req);if(!clean(b.name,100)||!clean(b.message,3000)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email(b.email)))return send(res,400,{error:'أدخل الاسم ورسالة التذكرة وبريداً إلكترونياً صحيحاً'});
   const d=db(),ticket={id:crypto.randomUUID(),name:clean(b.name,100),email:clean(b.email,150),subject:clean(b.subject,160),message:clean(b.message,3000),status:'open',createdAt:new Date().toISOString()};d.tickets.push(ticket);save(d);return send(res,201,{ok:true,id:ticket.id});
  }
  let pathname;try{pathname=decodeURIComponent(p)}catch{return res.writeHead(400).end()}
  if((pathname==='/'||pathname==='/index.html')&&req.method==='GET'&&db().settings?.maintenance){
   const page='<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>صيانة الموقع</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#10091a;color:#fff;font-family:Arial,sans-serif;text-align:center"><main style="padding:32px"><h1>RIOUX</h1><h2>الموقع قيد الصيانة حالياً</h2><p>نعمل على تحسين الموقع. يرجى المحاولة لاحقاً.</p></main></body></html>';
   res.writeHead(503,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Retry-After':'3600'});return res.end(page);
  }
  if(pathname==='/')pathname='/index.html';
  const fp=path.resolve(ROOT,'.'+pathname),relative=path.relative(ROOT,fp),protectedDataDirs=[path.resolve(ROOT,'data'),path.resolve(DATA)];if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return res.writeHead(403).end();const insideProtectedData=protectedDataDirs.some(dir=>fp===dir||fp.startsWith(dir+path.sep));if(relative.split(path.sep).some(part=>!part||part.startsWith('.'))||insideProtectedData||['server.js','package.json','README_AR.md','TEST_REPORT.md','.env','.env.example'].includes(path.basename(fp)))return res.writeHead(404).end('Not found');
  fs.readFile(fp,(e,b)=>{if(e){res.writeHead(404);return res.end('Not found')}res.writeHead(200,{'Content-Type':types[path.extname(fp).toLowerCase()]||'application/octet-stream','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'strict-origin-when-cross-origin','Permissions-Policy':'camera=(), microphone=(), geolocation=()'});res.end(b)});
 }catch(e){send(res,400,{error:'تعذر معالجة الطلب'})}
});
server.listen(PORT,'0.0.0.0',()=>console.log('RIOUX V23.7.0 running on port '+PORT));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{server.close(()=>{try{sqlite?.close()}catch{}process.exit(0)});setTimeout(()=>process.exit(1),5000).unref();});
