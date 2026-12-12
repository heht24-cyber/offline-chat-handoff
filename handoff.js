'use strict';
const receiptMarker='CHATCARRY-RECEIPT-1';
async function digest(s) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  return Array.from(new Uint8Array(bytes).slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
}
function encodeReceipt(obj) {
  const b=new TextEncoder().encode(JSON.stringify(obj));let raw='';
  for(let i=0;i<b.length;i+=8192)raw+=String.fromCharCode(...b.subarray(i,i+8192));
  return btoa(raw);
}
function readReceipt(text) {
  const m=/\n<!-- CHATCARRY-RECEIPT-1 ([A-Za-z0-9+/=]+) -->\s*$/.exec(text);
  if(!m)throw new Error('找不到交接记录。请选择此工具下载的原始 Markdown。');
  let obj;
  try{obj=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[1]),c=>c.charCodeAt(0))));}catch{throw new Error('交接记录损坏。');}
  if(obj?.v!==1 || typeof obj.chat!=='string' || !Array.isArray(obj.entries) || obj.entries.length>100000)throw new Error('交接记录格式不受支持。');
  const entries=new Map();
  for(const e of obj.entries){if(!Array.isArray(e)||e.length!==2||!e.every(k=>typeof k==='string'&&/^[a-f0-9]{32}$/.test(k))||entries.has(e[0]))throw new Error('交接记录含无效标识。');entries.set(...e);}
  const hidden=new Set();
  if(obj.skipped!==undefined){
    if(!Array.isArray(obj.skipped)||obj.skipped.length>100000)throw new Error('跳过记录格式无效。');
    for(const key of obj.skipped){if(typeof key!=='string'||!/^[a-f0-9]{32}$/.test(key)||entries.has(key))throw new Error('跳过记录格式无效。');hidden.add(key);}
  }
  // A skipped revision still has an older, delivered version. Keep its
  // original fingerprint for replacements and branch withdrawals.
  const skippedEdits=new Set();
  if(obj.skippedEdits!==undefined){
    if(!Array.isArray(obj.skippedEdits)||obj.skippedEdits.length>entries.size)throw new Error('跳过的改写记录格式无效。');
    for(const key of obj.skippedEdits){
      if(!entries.has(key)||skippedEdits.has(key))throw new Error('跳过的改写记录格式无效。');
      skippedEdits.add(key);
    }
  }
  return {chat:obj.chat,entries,hidden,skippedEdits};
}
async function compareMessages(chat,receipt) {
  if(receipt&&receipt.chat!==chat.id)throw new Error('上次交接稿来自另一段对话。');
  const rows=[];
  for(let first=0;first<chat.messages.length;first+=64) {
    const group=chat.messages.slice(first,first+64);
    rows.push(...await Promise.all(group.map(async m=>{
      const [key,hash]=await Promise.all([digest(JSON.stringify([chat.id,m.id])),digest(JSON.stringify([m.role,m.text,m.attachments]))]);
      const old=receipt?.entries.get(key);
      let kind='full';
      if(receipt){
        if(!old)kind=receipt.hidden.has(key)?'omitted':'new';
        else if(old===hash)kind='same';
        else kind=receipt.skippedEdits.has(key)?'deferred':'changed';
      }
      return {...m,key,hash,kind};
    })));
  }
  const active=new Set(rows.map(r=>r.key)), removed=receipt?Array.from(receipt.entries.keys()).filter(k=>!active.has(k)):[];
  return {rows,removed};
}
function createHandoff(chat,comparison,chosen,receipt,withdraw,note) {
  const rows=comparison.rows.filter(r=>chosen.has(r.key));
  const removed=withdraw?comparison.removed:[];
  if(!rows.length&&!removed.length)throw new Error('请至少勾选一条消息，或加入失效分支清单。');
  const entries=new Map(receipt?.entries||[]);
  const skipped=new Set(receipt?.hidden||[]);
  const skippedEdits=new Set(receipt?.skippedEdits);
  for(const r of comparison.rows){
    if(chosen.has(r.key)){
      skipped.delete(r.key);
      skippedEdits.delete(r.key);
    }
    else if(!entries.has(r.key))skipped.add(r.key);
    else if(r.kind==='changed')skippedEdits.add(r.key);
  }
  const plain=s=>String(s).replace(/[\r\n]+/g,' ').trim();
  const out=['# '+plain(chat.title),'',receipt?'这是一份增量交接稿，请和上次的交接稿一起使用。':'这是从旧对话中选出的历史记录，供新对话参考。'];
  if(note.trim())out.push('','## 这次想继续的事','',note.trim());
  if(removed.length){
    out.push('','## 原分支中已失效的记录','','当前分支已不包含以下编号。继续这段对话时，请忽略上次交接稿中的对应消息。','');
    for(const k of removed)out.push('- '+k);
  }
  for(const k of removed){
    entries.delete(k);
    if(skippedEdits.delete(k))skipped.add(k);
  }
  if(rows.length)out.push('','## 对话摘录');
  for(const r of rows){
    entries.set(r.key,r.hash);
    const revised=r.kind==='changed'||r.kind==='deferred';
    out.push('','### '+(r.role==='user'?'我':'助手')+(revised?'（替换上次同编号记录）':''),'','记录编号：'+r.key,'');
    // The quote makes nested headings and instructions visibly part of the old message.
    if(r.text)for(const line of r.text.split('\n'))out.push('> '+line);
    for(const f of r.attachments)out.push('','> [原附件需另行上传] '+plain(f));
  }
  const body=out.join('\n')+'\n';
  const record={v:1,chat:chat.id,entries:Array.from(entries),skipped:Array.from(skipped)};
  if(skippedEdits.size)record.skippedEdits=Array.from(skippedEdits);
  return {body,file:body+'\n<!-- '+receiptMarker+' '+encodeReceipt(record)+' -->\n',count:rows.length,removed:removed.length};
}
