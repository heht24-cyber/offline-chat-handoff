'use strict';
const $=id=>document.getElementById(id);
const el=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;};
const tabs={chats:[],active:null,compare:null,chosen:new Set(),drafts:new Map(),receipt:null,sample:false,token:0,page:40,chatPage:70};
let latestWorker=null;
function notice(msg,error=false){$('notice').textContent=msg;$('notice').hidden=!msg;$('notice').classList.toggle('error',error);}
function date(s){return s?new Date(s*1000).toLocaleDateString('zh-CN'):'日期未知';}
function dialog(title,body,action){$('dialogTitle').textContent=title;$('dialogBody').replaceChildren(body);$('dialogActions').replaceChildren(...(action?[action]:[]));if(!$('dialog').open)$('dialog').showModal();}
$('close').onclick=()=>$('dialog').close();
$('guide').onclick=()=>{const body=el('div');const list=el('ol','guideList');for(const t of ['在旧账号的 ChatGPT 设置中打开“数据控制”，申请导出数据，然后从邮件里下载 ZIP。','将 ZIP 拖进本页，也可以多选解压后的 conversations*.json 分卷。仅解析对话文本和附件名称。','选择一段对话，勾选消息，下载 Markdown。到新账号新建聊天，上传这份文件，再写下你想继续问的问题。','同一段对话更新后，把新导出包和上次下载的 Markdown 载入本页，即可只带走变动部分。'])list.append(el('li','',t));body.append(list,el('p','small','新账号会把文件作为参考资料。原侧栏、项目结构和原始附件需要另行处理。'));dialog('怎样开始',body);};
function renderShelf(){
  const q=$('search').value.trim().toLocaleLowerCase();
  const found=tabs.chats.filter(c=>!q||c.title.toLocaleLowerCase().includes(q)||c.messages.some(m=>
    m.text.toLocaleLowerCase().includes(q)||m.attachments.some(name=>name.toLocaleLowerCase().includes(q))));
  $('count').textContent=String(tabs.chats.length);
  const box=$('chats');box.replaceChildren();
  if(!found.length)box.append(el('p','emptyNote',tabs.chats.length?'没有匹配的对话。':'导入后可按标题、正文或附件名查找。'));
  for(const c of found.slice(0,tabs.chatPage)){
    const b=el('button','chat'+(tabs.active?.id===c.id?' active':''));b.setAttribute('aria-pressed',String(tabs.active?.id===c.id));
    b.append(el('b','',c.title),el('small','',date(c.time)+' · '+c.messages.length+' 条消息'));b.onclick=()=>activate(c);box.append(b);
  }
  if(found.length>tabs.chatPage){const b=el('button','linkButton','显示更多对话（共 '+found.length+' 段）');b.onclick=()=>{tabs.chatPage+=70;renderShelf();};box.append(b);}
  $('clear').hidden=!tabs.chats.length;
}
function stash(){if(tabs.active&&tabs.compare)tabs.drafts.set(tabs.active.id,{chosen:tabs.chosen,note:$('note').value,receipt:tabs.receipt,withdraw:$('withdraw').checked});}
async function activate(c,override=undefined){
  stash(); const ticket=++tabs.token;const saved=tabs.drafts.get(c.id);
  tabs.active=c;tabs.compare=null;tabs.page=40;tabs.receipt=override===undefined?(saved?.receipt||null):override;
  tabs.chosen=new Set();$('note').value=saved?.note||'';$('withdraw').checked=saved?.withdraw??true;
  $('start').hidden=true;$('reading').hidden=false;$('title').textContent=c.title;$('messages').replaceChildren();
  $('readmeta').textContent=tabs.sample?'示例档案':'本地档案';
  $('details').textContent=date(c.time)+' · '+c.messages.length+' 条可见消息'+(c.inferred?' · 缺少当前分支标记，已选最近叶节点':'');
  $('messages').scrollTop=0;renderShelf();updateDraft();
  try{
    const cmp=await compareMessages(c,tabs.receipt);if(ticket!==tabs.token)return;
    tabs.compare=cmp;
    if(override===undefined&&saved)tabs.chosen=new Set(saved.chosen);
    else if(tabs.receipt)tabs.chosen=new Set(cmp.rows.filter(r=>r.kind==='new'||r.kind==='changed').map(r=>r.key));
    else tabs.chosen=new Set(cmp.rows.map(r=>r.key));
    renderMessages();updateDraft();
  }catch(e){if(ticket===tabs.token)notice(e.message,true);}
}
function renderMessages(){
  const b=$('messages');b.replaceChildren();if(!tabs.compare)return;
  for(const [i,m] of tabs.compare.rows.slice(0,tabs.page).entries()){
    const row=el('section','message'),head=el('label','msgHead'),check=el('input');check.type='checkbox';check.checked=tabs.chosen.has(m.key);check.setAttribute('aria-label','选择第 '+(i+1)+' 条消息');
    check.onchange=()=>{if(check.checked)tabs.chosen.add(m.key);else tabs.chosen.delete(m.key);updateDraft();};
    head.append(check,el('strong','',m.role==='user'?'我':'助手'));
    if(m.kind!=='full')head.append(el('span','tag',({new:'新增',omitted:'上次已跳过',same:'已带走',changed:'已改写',deferred:'已跳过改写'})[m.kind]));
    row.append(head);
    if(m.text){
      const p=el('p','',m.text.length>1000?m.text.slice(0,1000)+'…':m.text);row.append(p);
      if(m.text.length>1000){const more=el('button','linkButton','展开整条');more.onclick=()=>{p.textContent=m.text;more.remove();};row.append(more);}
    }
    if(m.attachments.length)row.append(el('div','msgFile','附件需另传：'+m.attachments.join('、')));
    b.append(row);
  }
  $('more').hidden=tabs.compare.rows.length<=tabs.page;
}
function updateDraft(){
  const cmp=tabs.compare,sel=tabs.chosen,receipt=tabs.receipt;
  $('all').checked=!!cmp&&sel.size===cmp.rows.length;$('all').indeterminate=!!cmp&&sel.size>0&&sel.size<cmp.rows.length;
  $('all').disabled=!cmp;$('prior').disabled=!cmp;$('priorStatus').hidden=!receipt||!cmp;$('removePrior').hidden=!receipt;$('newOnly').hidden=!receipt;
  $('withdrawBox').hidden=!cmp?.removed.length;$('note').disabled=!tabs.active;
  if(receipt&&cmp){
    const deferred=cmp.rows.filter(r=>r.kind==='deferred').length;
    const changed=cmp.rows.filter(r=>r.kind==='changed').length+deferred;
    $('priorStatus').textContent='已对照上次交接稿：'+cmp.rows.filter(r=>r.kind==='same').length+' 条一致，'+changed+' 条改写，'+cmp.removed.length+' 条已离开当前分支。'+
      (deferred?'其中 '+deferred+' 条改写上次已跳过，需手动勾选。':'');
  }
  const ready=!!cmp&&(sel.size>0||($('withdraw').checked&&cmp.removed.length>0));
  $('download').disabled=!ready;$('preview').disabled=!ready;$('selected').textContent=sel.size+' 条';
  let len=0;if(cmp)for(const r of cmp.rows)if(sel.has(r.key))len+=r.text.length;
  $('charcount').textContent=len.toLocaleString('zh-CN')+' 字符';
}
$('all').onchange=()=>{tabs.chosen=new Set($('all').checked?tabs.compare.rows.map(r=>r.key):[]);renderMessages();updateDraft();};
$('newOnly').onclick=()=>{tabs.chosen=new Set(tabs.compare.rows.filter(r=>r.kind==='new'||r.kind==='changed').map(r=>r.key));renderMessages();updateDraft();};
$('withdraw').onchange=updateDraft;$('more').onclick=()=>{const before=$('messages').scrollTop;tabs.page+=40;renderMessages();$('messages').scrollTop=before;};
let searchTimer=0;$('search').oninput=()=>{clearTimeout(searchTimer);tabs.chatPage=70;searchTimer=setTimeout(renderShelf,100);};
function reset(){latestWorker?.terminate();latestWorker=null;tabs.token++;tabs.chats=[];tabs.active=null;tabs.compare=null;tabs.chosen=new Set();tabs.drafts.clear();tabs.receipt=null;tabs.sample=false;tabs.chatPage=70;$('note').value='';$('search').value='';$('reading').hidden=true;$('start').hidden=false;$('messages').replaceChildren();$('dialogBody').replaceChildren();$('dialogActions').replaceChildren();$('more').hidden=true;renderShelf();updateDraft();}
$('clear').onclick=()=>{reset();notice('本页中的档案和草稿已清空。');};
async function loadChats(result,sample=false){
  reset();tabs.chats=result.chats;tabs.sample=sample;
  await activate(result.chats[0]);notice((sample?'已打开示例档案。':'已导入 '+result.chats.length+' 段对话。')+(result.skipped?' 跳过 '+result.skipped+' 条无法读取或没有可见消息的记录。':'')+(result.duplicates?' 合并 '+result.duplicates+' 条重复记录。':''));
}
const workerEnd=`
self.onmessage=async ({data})=>{try{const result=await readArchives(data,(part,total)=>postMessage({part,total}));postMessage({result});}catch(e){postMessage({error:e.message||'读取失败'});}};
`;
function importFiles(files){
  if(!files.length)return;latestWorker?.terminate();if(!window.Worker){notice('此浏览器缺少本地解析所需的 Worker。请使用新版 Edge、Chrome 或 Firefox。',true);return;}
  const url=URL.createObjectURL(new Blob([$('archive-code').textContent,workerEnd],{type:'text/javascript'}));
  let worker;try{worker=new Worker(url);}catch(e){notice('无法启动本地解析：'+e.message,true);return;}finally{URL.revokeObjectURL(url);}
  latestWorker=worker;notice('正在本机读取档案…');
  worker.onmessage=async({data})=>{
    if(worker!==latestWorker)return;
    if(data.part){notice('正在本机读取第 '+data.part+' / '+data.total+' 个对话文件…');return;}
    worker.terminate();latestWorker=null;
    if(data.error){notice(data.error,true);return;}await loadChats(data.result);
  };
  worker.onerror=()=>{if(latestWorker===worker){latestWorker=null;worker.terminate();notice('本地解析失败。请检查导出文件，或先解压后选择 JSON。',true);}};
  worker.postMessage(files);
}
$('open').onclick=$('dropOpen').onclick=()=>$('files').click();
$('files').onchange=()=>{const files=Array.from($('files').files);$('files').value='';importFiles(files);};
function demoChat(){
 const samples=[['我','周五下班出发去苏州，周日晚上回来。两个人，想把行程排得松一点。'],['助手','周五只安排入住。周六上午留给博物馆，下午沿平江路散步。周日上午可以留给园林，午饭后返程。'],['我','更新一下：周六上午已经约了朋友。博物馆改到下午，周日想晚一点起床。'],['助手','那就把周六上午留空，下午只排博物馆。周日保留一个可选地点，等返程车次确定后再定。']];
 const make=(id,title,items,time)=>({id,title,time,inferred:false,messages:items.map(([role,text],i)=>({id:id+'-'+i,role:role==='我'?'user':'assistant',text,attachments:[]}))});
 return [make('example-travel','周末去苏州的行程',samples,1748563200),make('example-move','搬家当天的清单',[['我','新家周三交钥匙，旧房周六退租，需要一个三天的搬家清单。'],['助手','周三拍水电表并试钥匙，周四移交大件，周五清洁旧房。周六跟房东核对交还物品。']],1748390400)];
}
$('demo').onclick=()=>loadChats({chats:demoChat(),skipped:0,duplicates:0},true);
function output(){return createHandoff(tabs.active,tabs.compare,tabs.chosen,tabs.receipt,$('withdraw').checked,$('note').value);}
function downloadText(text,name){const u=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}));const a=el('a');a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),2500);}
$('download').onclick=()=>{try{const out=output();const name=tabs.active.title.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').slice(0,65)||'对话';
 downloadText(out.file,'续聊-'+name+(tabs.receipt?'-增量':'')+'.md');
 notice('已生成交接稿。把 Markdown 上传到新对话即可继续；保留这份文件供下次对照。');
 }catch(e){notice(e.message,true);}};
$('preview').onclick=()=>{try{const out=output(),p=el('pre','pre',out.body),b=el('button','primary','复制正文');b.onclick=async()=>{try{await navigator.clipboard.writeText(out.body);b.textContent='已复制';}catch{const range=document.createRange();range.selectNodeContents(p);const s=window.getSelection();s.removeAllRanges();s.addRange(range);b.textContent='正文已选中，请手动复制';}};dialog('交接稿预览',p,b);}catch(e){notice(e.message,true);}};
$('prior').onclick=()=>$('priorfile').click();$('priorfile').onchange=async()=>{
 const file=$('priorfile').files[0];$('priorfile').value='';if(!file)return;
 try{if(file.size>64*1024*1024)throw new Error('交接稿超过 64 MiB，请选择较小的交接稿。');const rec=readReceipt(await file.text());const chat=tabs.chats.find(c=>c.id===rec.chat);if(!chat)throw new Error('当前档案里没有这份交接稿对应的对话。请先导入同一账号的新导出包。');
 await activate(chat,rec);notice('已载入上次交接稿。已勾选新增和改写的消息；上次跳过的消息保持未选。');}catch(e){notice(e.message,true);}
};
$('removePrior').onclick=()=>{activate(tabs.active,null);notice('已切回完整交接模式。');};
let drag=0;function hasFiles(e){return Array.from(e.dataTransfer?.types||[]).includes('Files');}
window.addEventListener('dragenter',e=>{if(hasFiles(e)){e.preventDefault();drag++;$('dropShade').hidden=false;}});
window.addEventListener('dragleave',e=>{if(hasFiles(e)){drag=Math.max(0,drag-1);if(!drag)$('dropShade').hidden=true;}});
window.addEventListener('dragover',e=>{if(hasFiles(e))e.preventDefault();});
window.addEventListener('drop',e=>{if(!hasFiles(e))return;e.preventDefault();drag=0;$('dropShade').hidden=true;importFiles(Array.from(e.dataTransfer.files));});
renderShelf();updateDraft();

$('offlineCopy').hidden=location.protocol==='file:';
