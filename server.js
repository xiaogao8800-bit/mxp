import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';

const app=express();
app.use(express.json({limit:'8mb'}));
const root=path.dirname(fileURLToPath(import.meta.url));
const supa=process.env.SUPABASE_URL;
const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
async function db(pathname,opts={}) {
  if(!supa||!key) throw Error('Database is not configured');
  const response=await fetch(supa+'/rest/v1/'+pathname,{...opts,headers:{
    apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',
    Prefer:'return=representation',...opts.headers
  }});
  const body=await response.text();
  if(!response.ok) throw Error(body||'Database request failed ('+response.status+')');
  return body?JSON.parse(body):[];
}
function isAdmin(req) {
  const secret=process.env.ADMIN_PASSWORD;
  const provided=(req.get('authorization')||'').replace(/^Bearer\s+/i,'');
  if(!secret||!provided) return false;
  const a=Buffer.from(secret),b=Buffer.from(provided);
  return a.length===b.length&&timingSafeEqual(a,b);
}
function requireAdmin(req,res,next) {
  if(!process.env.ADMIN_PASSWORD) return res.status(503).json({error:'Set ADMIN_PASSWORD in the service environment to enable the admin panel.'});
  if(!isAdmin(req)) return res.status(401).json({error:'Admin password is incorrect.'});
  next();
}
const admin=express.Router();
admin.use(requireAdmin);
let catalogSync;
async function syncReferenceCatalog() {
  if(!catalogSync) catalogSync=(async()=>{
    const response=await fetch('https://parfummaker.com/api/products');
    if(!response.ok) throw Error('Reference catalog unavailable ('+response.status+')');
    const source=await response.json();
    const existing=await db('products?select=*&order=sort_order.asc');
    const byCode=new Map(existing.map(p=>[p.code,p]));
    const rows=source.map((p,index)=>{
      const old=byCode.get(p.model);
      return {
        code:p.model,name:old?.name||p.names?.en||p.name||p.model,
        brand:old?.brand||p.brand||'',
        size:old?.size||((p.capacity||'')+(p.concentration?' · '+p.concentration:'')).trim(),
        price:old?Number(old.price):Number(p.price)||0,
        active:old?.active??(p.active!==false),sort_order:old?.sort_order??index,
        model:p.model,category:p.category||'',concentration:p.concentration||'',
        capacity:p.capacity||'',in_stock:old?.in_stock??(p.inStock!==false),
        stock_quantity:old?.stock_quantity??null,description:old?.description||'',
        image:p.image||'',images:Array.isArray(p.images)?p.images:[],
        names:{...(p.names||{}),...(old?.names||{}),display_code:old?.names?.display_code||p.model},recent_adds30:Number(p.recentAdds30)||0,tag:p.tag||''
      };
    });
    await db('products?on_conflict=code',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows)});
    console.log('Reference catalog synchronized: '+source.length+' products');
  })().catch(error=>{catalogSync=null;throw error});
  return catalogSync;
}
app.get('/api/products',async(req,res)=>{
  try {
    await syncReferenceCatalog();
    res.json(await db('products?select=*&active=eq.true&model=not.is.null&order=sort_order.asc'));
  } catch(error) { res.status(503).json({error:error.message}); }
});
const defaults={whatsappLink:'https://wa.me/85293511831?s=p',whatsappPhone:'85293511831',managerLabel:'Ashley',content:{},theme:{}};
async function readSettings(){
  const rows=await db('site_content?id=eq.store-settings&select=content');
  return {...defaults,...(rows[0]?.content||{}),content:{...defaults.content,...(rows[0]?.content?.content||{})},theme:{...defaults.theme,...(rows[0]?.content?.theme||{})}};
}
app.get('/api/settings',async(req,res)=>{
  try { const settings=await readSettings();res.json(settings); }
  catch(error) { res.json(defaults); }
});
admin.get('/products',async(req,res)=>{
  try { await syncReferenceCatalog();res.json(await db('products?select=*&model=not.is.null&order=sort_order.asc')); }
  catch(error) { res.status(503).json({error:error.message}); }
});
const fields=['name','brand','size','price','active','in_stock','stock_quantity','description','category','concentration','capacity','image','images','names','tag'];
function cleanProduct(input) {
  const result={};
  for(const field of fields) if(input[field]!==undefined) result[field]=input[field];
  if(result.price!==undefined) result.price=Number(result.price);
  if(result.stock_quantity!==undefined) result.stock_quantity=result.stock_quantity===''||result.stock_quantity===null?null:Number(result.stock_quantity);
  return result;
}
admin.patch('/products/:code',async(req,res)=>{
  try {
    const patch=cleanProduct(req.body||{});
    if(patch.price!==undefined&&(!Number.isFinite(patch.price)||patch.price<0)) return res.status(400).json({error:'Enter a valid non-negative price.'});
    if(patch.stock_quantity!==undefined&&patch.stock_quantity!==null&&(!Number.isInteger(patch.stock_quantity)||patch.stock_quantity<0)) return res.status(400).json({error:'Enter a non-negative whole number for inventory.'});
    if(patch.stock_quantity!==undefined) patch.in_stock=patch.stock_quantity===null||patch.stock_quantity>0;
    const rows=await db('products?code=eq.'+encodeURIComponent(req.params.code),{method:'PATCH',body:JSON.stringify(patch)});
    if(!rows.length) return res.status(404).json({error:'Product not found.'});
    res.json(rows[0]);
  } catch(error) { res.status(400).json({error:error.message}); }
});
admin.post('/products',async(req,res)=>{
  try {
    const body=req.body||{},code=String(body.code||'').trim().toUpperCase();
    if(!/^[A-Z0-9_-]{2,24}$/.test(code)) return res.status(400).json({error:'Use a product code with 2–24 letters or numbers.'});
    const product=cleanProduct(body);
    if(!product.name||!product.brand) return res.status(400).json({error:'Product name and brand are required.'});
    if(!Number.isFinite(product.price)||product.price<0) return res.status(400).json({error:'Enter a valid non-negative price.'});
    if(product.stock_quantity===undefined) product.stock_quantity=0;
    if(product.stock_quantity!==null&&(!Number.isInteger(product.stock_quantity)||product.stock_quantity<0)) return res.status(400).json({error:'Enter a non-negative whole number for inventory.'});
    if(product.stock_quantity!==null) product.in_stock=product.stock_quantity>0;
    const existing=await db('products?select=code&code=eq.'+encodeURIComponent(code));
    if(existing.length) return res.status(409).json({error:'That product code is already in use.'});
    const order=await db('products?select=sort_order&order=sort_order.desc&limit=1');
    const created={code,model:code,active:true,in_stock:true,stock_quantity:0,description:'',sort_order:(order[0]?.sort_order||0)+1,category:'',concentration:'',capacity:'',image:'',images:[],names:{},tag:'',...product};
    const rows=await db('products',{method:'POST',body:JSON.stringify(created)});
    res.status(201).json(rows[0]);
  } catch(error) { res.status(400).json({error:error.message}); }
});
const imageTypes={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
let imageBucketReady;
async function ensureImageBucket(){
  if(!imageBucketReady) imageBucketReady=(async()=>{
    const response=await fetch(supa+'/storage/v1/bucket',{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({id:'product-images',name:'product-images',public:true,file_size_limit:5*1024*1024,allowed_mime_types:Object.keys(imageTypes)})});
    if(!response.ok){const message=await response.text();if(response.status!==409&&!/already exists/i.test(message))throw Error(message||'Could not create the product image storage bucket.');}
  })().catch(error=>{imageBucketReady=null;throw error});
  await imageBucketReady;
}
admin.post('/uploads',async(req,res)=>{
  try {
    const {type,data}=req.body||{},extension=imageTypes[type];
    if(!extension||typeof data!=='string'||!/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return res.status(400).json({error:'Choose a valid JPEG, PNG or WebP image.'});
    const bytes=Buffer.from(data,'base64');
    if(!bytes.length||bytes.length>5*1024*1024) return res.status(413).json({error:'Images must be 5 MB or smaller.'});
    const signature=type==='image/jpeg'?bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff:type==='image/png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
    if(!signature) return res.status(400).json({error:'The selected file is not a valid image.'});
    await ensureImageBucket();
    const objectPath='products/'+randomUUID()+'.'+extension;
    const response=await fetch(supa+'/storage/v1/object/product-images/'+objectPath,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':type,'x-upsert':'true','cache-control':'3600'},body:bytes});
    if(!response.ok) throw Error(await response.text()||'Could not upload image.');
    res.status(201).json({url:supa+'/storage/v1/object/public/product-images/'+objectPath});
  } catch(error) { res.status(400).json({error:error.message}); }
});
admin.put('/settings',async(req,res)=>{
  try {
    const old=await readSettings(),input=req.body||{};
    const whatsappLink=String(input.whatsappLink??old.whatsappLink??defaults.whatsappLink).trim();
    let validWhatsAppLink=false;
    try { const link=new URL(whatsappLink); validWhatsAppLink=link.protocol==='https:'&&link.hostname==='wa.me'&&/^\/[0-9]+$/.test(link.pathname)&&link.href.length<=300; } catch {}
    if(!validWhatsAppLink) return res.status(400).json({error:'Enter a valid WhatsApp link, such as https://wa.me/85293511831?s=p.'});
    const settings={...old,whatsappLink,whatsappPhone:String(input.whatsappPhone??old.whatsappPhone).replace(/[^0-9]/g,''),managerLabel:String(input.managerLabel??old.managerLabel).slice(0,80),content:{...old.content,...(input.content||{})},theme:{...old.theme,...(input.theme||{})}};
    const rows=await db('site_content?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify([{id:'store-settings',content:settings,updated_at:new Date().toISOString()}])});
    res.json(rows[0]?.content||settings);
  } catch(error) { res.status(400).json({error:error.message}); }
});
app.use('/api/admin',admin);
app.use(express.static(path.join(root,'dist')));
app.use((req,res)=>res.sendFile(path.join(root,'dist','index.html')));
const port=process.env.PORT||3000;
app.listen(port,'0.0.0.0',()=>console.log('Store running on '+port));
