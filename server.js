import express from 'express';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const app=express();
app.use(express.json({limit:'1mb'}));
const root=path.dirname(fileURLToPath(import.meta.url));
const supa=process.env.SUPABASE_URL;const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
async function db(pathname,opts={}){if(!supa||!key)throw Error('Database is not configured');const r=await fetch(`${supa}/rest/v1/${pathname}`,{...opts,headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json',Prefer:'return=representation',...opts.headers}});let body=await r.text();if(!r.ok)throw Error(body||`Database request failed (${r.status})`);return body?JSON.parse(body):[]}
app.get('/api/products',async(req,res)=>{try{res.json(await db('products?select=*&active=eq.true&order=sort_order.asc'))}catch(e){res.status(503).json({error:e.message})}});
app.get('/api/site-content',async(req,res)=>{try{const rows=await db('site_content?select=content&id=eq.main&limit=1');res.json(rows[0]?.content||null)}catch(e){res.status(503).json({error:e.message})}});
app.use('/api/admin',async(req,res,next)=>{if(!process.env.ADMIN_PASSWORD)return res.status(503).json({error:'Admin password is not configured'});if(req.get('x-admin-password')!==process.env.ADMIN_PASSWORD)return res.status(401).json({error:'密码不正确'});next()});
app.get('/api/admin/site-content',async(req,res)=>{try{const rows=await db('site_content?select=content&id=eq.main&limit=1');res.json(rows[0]?.content||null)}catch(e){res.status(503).json({error:e.message})}});
app.put('/api/admin/site-content',async(req,res)=>{try{const rows=await db('site_content?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=representation'},body:JSON.stringify({id:'main',content:req.body,updated_at:new Date().toISOString()})});res.json(rows[0]?.content||req.body)}catch(e){res.status(400).json({error:e.message})}});
app.get('/api/admin/products',async(req,res)=>{try{res.json(await db('products?select=*&order=sort_order.asc'))}catch(e){res.status(503).json({error:e.message})}});
app.post('/api/admin/products',async(req,res)=>{try{const rows=(Array.isArray(req.body[0])?req.body:[req.body]).map((p,i)=>({code:p[0],name:p[1],brand:p[2],size:p[3],price:Number(p[4]),sort_order:i,active:true}));res.status(201).json(await db('products',{method:'POST',body:JSON.stringify(rows)}))}catch(e){res.status(400).json({error:e.message})}});
app.patch('/api/admin/products/:id',async(req,res)=>{try{const p=req.body;res.json(await db(`products?id=eq.${encodeURIComponent(req.params.id)}`,{method:'PATCH',body:JSON.stringify({code:p[0],name:p[1],brand:p[2],size:p[3],price:Number(p[4])})}))}catch(e){res.status(400).json({error:e.message})}});
app.delete('/api/admin/products/:id',async(req,res)=>{try{await db(`products?id=eq.${encodeURIComponent(req.params.id)}`,{method:'DELETE'});res.status(204).end()}catch(e){res.status(400).json({error:e.message})}});
app.use(express.static(path.join(root,'dist')));app.use((req,res)=>res.sendFile(path.join(root,'dist','index.html')));
const port=process.env.PORT||3000;app.listen(port,'0.0.0.0',()=>console.log(`Store running on ${port}`));
