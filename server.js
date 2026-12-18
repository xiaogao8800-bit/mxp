import express from 'express';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const app=express();
app.use(express.json({limit:'1mb'}));
const root=path.dirname(fileURLToPath(import.meta.url));
const supa=process.env.SUPABASE_URL;const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
async function db(pathname,opts={}){if(!supa||!key)throw Error('Database is not configured');const r=await fetch(`${supa}/rest/v1/${pathname}`,{...opts,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:'return=representation',...opts.headers}});let body=await r.text();if(!r.ok)throw Error(body||`Database request failed (${r.status})`);return body?JSON.parse(body):[]}
let catalogSync;
async function syncReferenceCatalog(){
  if(!catalogSync)catalogSync=(async()=>{
    const response=await fetch('https://parfummaker.com/api/products');
    if(!response.ok)throw Error(`Reference catalog unavailable (${response.status})`);
    const source=await response.json(),existing=await db('products?select=*&order=sort_order.asc'),byCode=new Map(existing.map(p=>[p.code,p]));
    const rows=source.map((p,index)=>{const old=byCode.get(p.model);return{code:p.model,name:old?.name||p.names?.en||p.name||p.model,brand:old?.brand||p.brand||'',size:old?.size||`${p.capacity||''}${p.concentration?` · ${p.concentration}`:''}`.trim(),price:old?Number(old.price):Number(p.price)||0,active:p.active!==false,sort_order:index,model:p.model,category:p.category||'',concentration:p.concentration||'',capacity:p.capacity||'',in_stock:p.inStock!==false,image:p.image||'',images:Array.isArray(p.images)?p.images:[],names:p.names||{},recent_adds30:Number(p.recentAdds30)||0,tag:p.tag||''}});
    await db('products?on_conflict=code',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(rows)});
    console.log(`Reference catalog synchronized: ${source.length} products`);
  })().catch(e=>{catalogSync=null;throw e});
  return catalogSync;
}
app.get('/api/products',async(req,res)=>{try{await syncReferenceCatalog();res.json(await db('products?select=*&active=eq.true&model=not.is.null&order=sort_order.asc'))}catch(e){res.status(503).json({error:e.message})}});
app.use(express.static(path.join(root,'dist')));app.use((req,res)=>res.sendFile(path.join(root,'dist','index.html')));
const port=process.env.PORT||3000;app.listen(port,'0.0.0.0',()=>console.log(`Store running on ${port}`));
