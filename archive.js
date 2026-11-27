/* Pure archive and conversation routines. Used inside a dedicated browser worker. */
'use strict';
const MiB = 1024 * 1024;
const MAX_PART = 192 * MiB, MAX_TOTAL = 384 * MiB;
const decoder = new TextDecoder('utf-8', {fatal:true});
const view = b => new DataView(b.buffer,b.byteOffset,b.byteLength);
const partName = p => /(?:^|\/)conversations(?:[-_]\d+)?\.json$/i.test(p);
const zipError = () => new Error('压缩包目录损坏或格式不支持。请解压后选择 conversations*.json。');
async function bytes(file, start, length) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length < 0 || start+length > file.size) throw zipError();
  return new Uint8Array(await file.slice(start,start+length).arrayBuffer());
}
function int64(d, pos) {
  const n = Number(d.getBigUint64(pos,true));
  if (!Number.isSafeInteger(n)) throw zipError();
  return n;
}
async function directory(file) {
  const n=Math.min(file.size,65557), tail=await bytes(file,file.size-n,n), d=view(tail);
  let e=n-22;
  while(e>=0 && !(d.getUint32(e,true)===0x06054b50 && e+22+d.getUint16(e+20,true)===n)) e--;
  if(e<0 || d.getUint16(e+4,true) || d.getUint16(e+6,true)) throw zipError();
  let count=d.getUint16(e+10,true), size=d.getUint32(e+12,true), offset=d.getUint32(e+16,true);
  if(count===65535 || size===0xffffffff || offset===0xffffffff) {
    const locator=view(await bytes(file,file.size-n+e-20,20));
    if(locator.getUint32(0,true)!==0x07064b50 || locator.getUint32(4,true)!==0 || locator.getUint32(16,true)!==1) throw zipError();
    const z=view(await bytes(file,int64(locator,8),56));
    if(z.getUint32(0,true)!==0x06064b50 || z.getUint32(16,true) || z.getUint32(20,true)) throw zipError();
    count=int64(z,32); size=int64(z,40); offset=int64(z,48);
  }
  if(size>32*MiB || count>300000) throw new Error('ZIP 目录太大。请解压后选择对话 JSON。');
  const central=await bytes(file,offset,size), c=view(central), entries=[];
  let at=0;
  for(let i=0;i<count;i++) {
    if(at+46>size || c.getUint32(at,true)!==0x02014b50) throw zipError();
    const nameSize=c.getUint16(at+28,true), extraSize=c.getUint16(at+30,true), end=at+46+nameSize+extraSize+c.getUint16(at+32,true);
    if(end>size) throw zipError();
    const name=new TextDecoder().decode(central.subarray(at+46,at+46+nameSize));
    if(partName(name)) {
      let raw=c.getUint32(at+24,true), packed=c.getUint32(at+20,true), local=c.getUint32(at+42,true);
      if([raw,packed,local].includes(0xffffffff)) {
        const extraEnd=at+46+nameSize+extraSize;
        for(let x=at+46+nameSize; x+4<=extraEnd;) {
          const tag=c.getUint16(x,true), len=c.getUint16(x+2,true); let p=x+4; x=p+len;
          if(x>extraEnd) throw zipError();
          if(tag===1) {
            function take(){if(p+8>x) throw zipError(); const val=int64(c,p); p+=8;return val;}
            if(raw===0xffffffff) raw=take(); if(packed===0xffffffff) packed=take(); if(local===0xffffffff) local=take(); break;
          }
        }
      }
      entries.push({name,raw,packed,local,method:c.getUint16(at+10,true),flags:c.getUint16(at+8,true),crc:c.getUint32(at+16,true)});
    }
    at=end;
  }
  if(!entries.length) throw new Error('ZIP 里没有 conversations.json 或编号分卷。请使用 ChatGPT 导出的完整 ZIP 或对话 JSON。');
  return entries.sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++) i=(i>>>1)^((i&1)?0xedb88320:0); return i>>>0;});
async function unzipPart(file,p) {
  if(p.flags&1 || ![0,8].includes(p.method)) throw new Error('不支持加密 ZIP 或此压缩方式。请先解压。');
  const h=view(await bytes(file,p.local,30));
  if(h.getUint32(0,true)!==0x04034b50) throw zipError();
  const begin=p.local+30+h.getUint16(26,true)+h.getUint16(28,true);
  if(begin+p.packed>file.size || p.raw>MAX_PART) throw zipError();
  let stream=file.slice(begin,begin+p.packed).stream();
  if(p.method===8) {
    let decompress;
    try { decompress=new DecompressionStream('deflate-raw'); }
    catch { throw new Error('此浏览器无法解压 ZIP。请改用新版 Edge 或 Chrome，或选择解压后的 JSON。'); }
    stream=stream.pipeThrough(decompress);
  }
  const reader=stream.getReader(), output=new Uint8Array(p.raw); let length=0,crc=0xffffffff;
  for(;;) {
    const {done,value}=await reader.read(); if(done) break;
    if(length+value.length>p.raw) {await reader.cancel();throw zipError();}
    output.set(value,length);length+=value.length;
    for(const b of value) crc=(crc>>>8)^crcTable[(crc^b)&255];
  }
  if(length!==p.raw || ((crc^0xffffffff)>>>0)!==p.crc) throw zipError();
  return decoder.decode(output);
}
function asTime(x) { const n=Number(x); return Number.isFinite(n) && n>0 && n<253402300800 ? n : 0; }
function contentOf(m) {
  const c=m.content||{}, parts=Array.isArray(c.parts)?c.parts:[], body=[], files=new Set();
  const meta=Array.isArray(m.metadata?.attachments)?m.metadata.attachments:[];
  for(const a of meta) if(typeof a?.name==='string') files.add(a.name);
  let media=0;
  for(const v of parts) {
    if(typeof v==='string') body.push(v);
    else if(v && typeof v==='object') {
      if(typeof v.text==='string') body.push(v.text);
      else if(typeof v.transcript==='string') body.push(v.transcript);
      if(v.asset_pointer || /(?:image|audio|video|file)/.test(v.content_type||'')) media++;
    }
  }
  if(!body.length && typeof c.text==='string') body.push(c.text);
  if(!body.length && typeof c.result==='string' && c.content_type==='execution_output') body.push(c.result);
  const attachments=Array.from(files); if(media>attachments.length) attachments.push('未命名媒体 × '+(media-attachments.length));
  return {text:body.join('\n').trim(),attachments};
}
function inferLeaf(map) {
  const children=new Map();
  for(const [id,node] of map) {
    if(!node || typeof node!=='object') continue;
    const parent=node.parent??null;
    if(!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(id);
  }
  // An export may end a branch with one or more undated structural nodes.
  // Walk from the roots so shared prefixes are visited only once.
  const pending=(children.get(null)||[]).map(id=>[id,0]);
  let leaf=null, latest=0;
  while(pending.length) {
    const [id,parentTime]=pending.pop();
    const time=asTime(map.get(id).message?.create_time)||parentTime;
    const next=children.get(id);
    if(next) {
      for(const child of next) pending.push([child,time]);
    } else if(leaf===null || time>latest || (time===latest && id.localeCompare(leaf)<0)) {
      leaf=id;
      latest=time;
    }
  }
  if(leaf===null) throw new Error('对话分支断裂或循环。');
  return leaf;
}
function normalize(c) {
  if(!c || !c.mapping || typeof c.mapping!=='object' || Array.isArray(c.mapping)) return null;
  const map=new Map(Object.entries(c.mapping)), title=String(c.title||'未命名对话');
  if(!map.size) return null;
  let leaf=c.current_node, inferred=false;
  if(!map.has(leaf)) {
    leaf=inferLeaf(map); inferred=true;
  }
  const seen=new Set(), list=[]; let node=leaf;
  while(node!=null) {
    if(seen.has(node) || !map.has(node)) throw new Error('对话分支断裂或循环。');
    seen.add(node);const v=map.get(node);if(!v || typeof v!=='object') throw new Error('无效对话节点。');
    const m=v.message,role=m?.author?.role;
    if((role==='user'||role==='assistant') && m.channel!=='analysis' && !m.metadata?.is_visually_hidden_from_conversation &&
       (!m.recipient||m.recipient==='all') && !['thoughts','reasoning_recap','user_editable_context','model_editable_context'].includes(m.content?.content_type)) {
      const {text,attachments}=contentOf(m);
      if(text||attachments.length) list.push({id:node,role,text,attachments});
    }
    node=v.parent;
  }
  if(!list.length) return null;
  const root=Array.from(seen).at(-1);
  return {id:String(c.conversation_id||c.id||('root/'+root+'/'+list.at(-1).id)),title,time:asTime(c.update_time)||asTime(c.create_time),
          inferred,messages:list.reverse()};
}
async function readArchives(files, progress=()=>{}) {
  const jobs=[];let total=0;
  for(const f of files) {
    if(/\.zip$/i.test(f.name)) for(const item of await directory(f)) jobs.push({f,item,size:item.raw,name:item.name});
    else if(/\.json$/i.test(f.name)) jobs.push({f,size:f.size,name:f.name});
    else throw new Error('请选 ZIP 或 JSON；上次的 .md 请用“载入上次交接稿”。');
  }
  for(const j of jobs){total+=j.size; if(j.size>MAX_PART||total>MAX_TOTAL) throw new Error('此批对话 JSON 过大。每份限 192 MiB、每批限 384 MiB，请分批选择导出分卷。');}
  const chats=new Map();let skipped=0,duplicates=0;
  for(let i=0;i<jobs.length;i++) {
    const j=jobs[i];progress(i+1,jobs.length);
    let obj;try{obj=JSON.parse(j.item?await unzipPart(j.f,j.item):decoder.decode(await j.f.arrayBuffer()));}
    catch(e){throw new Error(j.name+' · '+e.message);}
    const items=Array.isArray(obj)?obj:Array.isArray(obj?.conversations)?obj.conversations:obj?.mapping?[obj]:null;
    if(!items) throw new Error(j.name+' 不是对话导出。请选择 conversations*.json。');
    for(const x of items) {
      let c;try{c=normalize(x);}catch{skipped++;continue;}
      if(!c){skipped++;continue;}
      const old=chats.get(c.id); if(old)duplicates++;
      if(!old || c.time>old.time || (c.time===old.time&&c.messages.length>old.messages.length)) chats.set(c.id,c);
    }
  }
  if(!chats.size) throw new Error('没有找到可读的用户或助手消息。跳过 '+skipped+' 条记录。');
  return {chats:Array.from(chats.values()).sort((a,b)=>b.time-a.time||a.title.localeCompare(b.title)),skipped,duplicates};
}
