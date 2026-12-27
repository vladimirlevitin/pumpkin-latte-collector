/* FB Bur 0.5.34.4-alpha: feed-order observations + structured comment threads + live page identity. */
(() => {
'use strict';
if(window.__burCollector0524)return;window.__burCollector0524=true;
const C=window.FBBurCore,F=window.BurFeedScroll;let busy=false,noNew=0,noMove=0,lastJobId=null;const PAGE_INSTANCE=String(Math.trunc(Number(globalThis.performance?.timeOrigin)||Date.now()))+'-'+Math.random().toString(36).slice(2);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const groupFromURL=()=>decodeURIComponent(location.pathname.match(/^\/groups\/([^/]+)/)?.[1]||'');
const isFeed=()=>/^\/groups\/[^/]+\/?$/.test(location.pathname);
const getPostId=()=>C.idFromPermalink(location.href,groupFromURL());
async function send(type,extra={}){try{const r=await chrome.runtime.sendMessage({type,...extra});if(!r?.ok)throw Error(r?.error||'Нет ответа');return r.result;}catch(e){throw Error(String(e.message||e));}}
function currentCards(group,opts={}){
 const found=new Map();let nodes=C.postNodes(document,null,opts);
 if(opts.modalRoot){nodes=nodes.filter(n=>opts.modalRoot.contains(n));if(!nodes.length)nodes=[opts.modalRoot];}
 if(!nodes.length){const fallback=C.permalinkPostRoot(document,group,location.href);if(fallback)nodes=[fallback];}
 for(const node of nodes){const row=C.extractCard(node,group,location.href);if(row)found.set(row.key,row);}
 return [...found.values()];
}
// 0.5.31: memory guard. Facebook keeps every scrolled feed card in the page; after
// 6-7 months of history the tab reached ~6 GB and froze. Cards far above the viewport
// whose IDs were already handed to the worker are emptied in place: media released,
// children removed, the outer element keeps its exact height so the scroll position
// and every card below it stay where they were. The checkpoint / live boundary and the
// nearest cards above the viewport are never touched.
const PRUNE={submitted:new Set(),pruned:0,keep:6,above:3};
function rememberSubmitted(observations){for(const o of observations||[])if(o?.post?.post_id)PRUNE.submitted.add(String(o.post.post_id));}
function releaseMedia(node){
 for(const v of node.querySelectorAll('video')){try{v.pause();v.removeAttribute('src');v.querySelectorAll('source').forEach(x=>x.removeAttribute('src'));v.load();}catch{}}
 for(const img of node.querySelectorAll('img')){try{img.removeAttribute('srcset');img.src='data:image/gif;base64,R0lGODlhAQABAAAAACw=';}catch{}}
}
function pruneFeed(job){
 if(!isFeed()||!job)return 0;
 const vh=Math.max(1,Number(window.innerHeight)||800),protect=new Set([job.checkpointPostId,job.liveBoundaryPostId,job.lastCollectedPostId].filter(Boolean).map(String));
 const passed=[];
 for(const node of C.postNodes(document)){
  if(node.dataset?.burPruned)continue;
  const r=node.getBoundingClientRect?.();if(!r||!(r.bottom<-PRUNE.above*vh)||!(r.height>0))continue;
  const row=C.extractCard(node,job.group,location.href);const id=row?.post_id&&String(row.post_id);
  if(!id||protect.has(id)||!PRUNE.submitted.has(id))continue;
  passed.push({node,bottom:r.bottom,height:r.height});
 }
 passed.sort((a,b)=>b.bottom-a.bottom);
 let n=0;
 for(const {node,height} of passed.slice(PRUNE.keep)){
  try{releaseMedia(node);node.style.boxSizing='border-box';node.style.height=height+'px';node.style.minHeight=height+'px';node.style.maxHeight=height+'px';node.style.overflow='hidden';node.style.contain='strict';node.replaceChildren();node.dataset.burPruned='1';node.removeAttribute('role');if(node.hasAttribute('data-pagelet')){node.dataset.burPagelet=node.getAttribute('data-pagelet');node.removeAttribute('data-pagelet');}n++;}catch{}
 }
 PRUNE.pruned+=n;return n;
}
function feedObservations(group){
 const found=new Map(),vh=Math.max(1,Number(window.innerHeight)||800);
 for(const node of C.postNodes(document)){
  const row=C.extractCard(node,group,location.href);if(!row?.post_id)continue;
  const rect=node.getBoundingClientRect?.();
  const top=Number.isFinite(rect?.top)?Number(rect.top):null,bottom=Number.isFinite(rect?.bottom)?Number(rect.bottom):null;
  const visible=top!==null&&bottom!==null&&bottom>0&&top<vh;
  const overlap=visible?Math.max(0,Math.min(vh,bottom)-Math.max(0,top)):0;
  const obs={post:row,top,bottom,visible,viewportHeight:vh};
  const prev=found.get(row.key);
  // A post can have nested/duplicate wrappers. Keep the geometry with the largest
  // actual viewport overlap; if neither is visible, keep the one nearest the viewport.
  const distance=visible?0:top===null?1e12:top>=vh?top-vh:Math.max(0,-bottom);
  const prevDistance=prev?prev.visible?0:prev.top===null?1e12:prev.top>=vh?prev.top-vh:Math.max(0,-prev.bottom):1e12;
  if(!prev||prev.post.is_pinned&&!row.is_pinned||Boolean(prev.post.is_pinned)===Boolean(row.is_pinned)&&(overlap>(prev._overlap||0)||(overlap===(prev._overlap||0)&&distance<prevDistance)))found.set(row.key,{...obs,_overlap:overlap});
 }
 return [...found.values()].map(({_overlap,...x})=>x).sort((a,b)=>{
  const at=Number.isFinite(a.top)?a.top:Number.POSITIVE_INFINITY,bt=Number.isFinite(b.top)?b.top:Number.POSITIVE_INFINITY;
  return at-bt||String(a.post.post_id).localeCompare(String(b.post.post_id));
 });
}
function closeOwnedDialog(dialog){
 if(!dialog?.isConnected)return true;
 const controls=[...dialog.querySelectorAll('button,[role="button"]')];
 for(const el of controls){
  const label=C.clean(el.getAttribute('aria-label')||el.getAttribute('title')||el.innerText||el.textContent||'');
  if(/^(?:Закрыть|Close|סגור|×|x)$/iu.test(label)){try{el.click();return true;}catch{}}
 }
 try{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));}catch{}
 return !dialog.isConnected;
}
async function harvestOwnedCommentDialog(dialog,job,expected){
 let temp=null,unchanged=0,lastSignature='',paused=false,blocked=false,settled=false;
 while(dialog?.isConnected){
  const current=await send('status');
  if(!current||current.id!==job.id||current.paused||current.stage!=='deep'||current.queue?.[current.index]!==expected){paused=true;break;}
  const comments=C.extractVisibleComments(dialog);
  if(comments.length)temp=C.mergePosts(temp,{group:job.group,post_id:expected,permalink:C.canonicalUrl(job.group,expected),post_text:'',comments,collector:C.collector},job.group);
  const signature=JSON.stringify((temp?.comments||[]).map(c=>[c.id,c.text,c.text_is_partial,c.parent_id]));
  if(temp){const saved=await send('deepProgress',{id:expected,post:temp,source:'owned_reply_dialog'});if(saved?.paused||saved?.ignored||saved?.stage&&saved.stage!=='deep'){paused=true;break;}}
  const remaining=C.expandVisible([dialog],Number.MAX_SAFE_INTEGER,'deep',true);
  unchanged=signature===lastSignature?unchanged+1:0;lastSignature=signature;
  if(unchanged>=3){blocked=remaining>0;settled=!blocked;break;}
  const clicks=C.expandVisible([dialog],1,'deep');
  await delay(clicks?500:160);
  const movement=await F.advanceDialog(dialog,window,delay);
  if(movement.moved)unchanged=0;
 }
 if(!paused&&!settled)blocked=true;
 closeOwnedDialog(dialog);for(let i=0;i<8&&dialog?.isConnected;i++)await delay(120);
 if(dialog?.isConnected)blocked=true;
 return {comments:temp?.comments||[],paused,blocked};
}
// 0.5.34.4: in a narrow window Facebook lays the open post out in the page itself: the dialog box is one screen
// high, its content overflows it, and the PAGE scrolls. Once scrolled, the box is above the viewport, so
// F.detailDialog no longer sees it. Keep the verified dialog for this post while its content is still on screen.
let keptDetail=null,keptDetailPost=null;
const contentBottom=el=>{const r=el.getBoundingClientRect();return Math.max(r.bottom,r.top+(el.scrollHeight||0));};
function postDialog(){
 const id=getPostId(),found=F.detailDialog(document,window);
 if(found){keptDetail=found;keptDetailPost=id;return found;}
 if(keptDetail&&id&&keptDetailPost===id&&keptDetail.isConnected&&!keptDetail.closest('[aria-hidden="true"]')&&contentBottom(keptDetail)>0)return keptDetail;
 keptDetail=null;keptDetailPost=null;return null;
}
// Scroll the page under an open post dialog, only while that dialog still has content below the screen.
async function advancePostPage(dialog){
 const vh=Math.max(1,Number(window.innerHeight)||700);
 if(!dialog?.isConnected||contentBottom(dialog)<=vh+4)return {moved:false,tries:[]};
 const before=Number(window.scrollY)||0;window.scrollBy(0,Math.max(280,Math.min(850,Math.round(vh*.65))));
 await delay(170);const after=Number(window.scrollY)||0;
 return {moved:after>before+4,tries:[{container:'post-page',before,after,moved:after>before+4}]};
}
async function handleObstruction(job,phase){
 const deep=job.stage==='deep',expected=deep?job.queue?.[job.index]:null,actual=deep?getPostId():null;
 if(deep&&actual!==expected)return false;
 const target=deep?postDialog():null;
 const blocked=deep?F.deepObstruction(document,window,target):F.obstruction(document,window,target);
 if(!blocked)return false;
 await send('obstructed',{stage:job.stage,diagnostics:{...blocked,phase,current_url:location.href,target_found:Boolean(target)}});
 return true;
}
// Checkpoint-only scanner. A batch is 10/50 OBSERVED substeps, never a blind jump.
// Persisted worker state is authoritative; no ID ordering or replacement is used.
// 0.5.33: cheap "still running?" probe for the seek loop (falls back to full status on older workers).
async function seekStopped(id){let j;try{j=await send('seekStatus');}catch{j=await send('status');}return !j||j.id!==id||j.paused||j.stage!=='discover'||!j.checkpointPending;}
// 0.5.33: when Facebook stops loading the feed during seek, nudge it (up, then to the very
// bottom) and wait longer each time, instead of pausing the whole run after ~30 s.
let SEEK_KICKS=0;const SEEK_KICK_LIMIT=6;
async function kickFeed(n,id){
 const vh=Math.max(1,Number(window.innerHeight)||800);
 const els=[document.scrollingElement||document.documentElement,...(F.getCandidates?F.getCandidates(document,window):[])];
 const toBottom=()=>{try{window.scrollTo(0,(document.scrollingElement||document.documentElement).scrollHeight);}catch{}for(const el of els){try{if(el&&el!==document.scrollingElement&&el!==document.documentElement&&el!==document.body)el.scrollTop=el.scrollHeight;}catch{}}};
 try{window.scrollBy(0,-2*vh);}catch{}
 await delay(1500);if(await seekStopped(id))return false;
 toBottom();
 const wait=Math.min(15000,3000*n);
 for(let t=0;t<wait;t+=1000){await delay(1000);if(await seekStopped(id))return false;}
 return true;
}
async function seekCheckpoint(initial){
 let job=initial;
 const S=window.BurCheckpointSeek;
 for(let i=0;i<50;i++){
  job=await send('status');
  if(!job||job.id!==initial.id||job.paused||job.stage!=='discover'||!job.checkpointPending||job.rewindPending)return;
  const order=C.inspectFeedOrder(document);
  if(!job.feedOrder?.verified||job.feedOrder.page_instance!==PAGE_INSTANCE||order.status==='other_order'){await send('feedOrderLost',{pageInstance:PAGE_INSTANCE,feed_order:order});return;}
  if(await handleObstruction(job,'поиск checkpoint'))return;
  const result=await S.step({job,doc:document,view:window,scroll:F,observe:()=>feedObservations(job.group),wait:delay,
   submit:async observations=>{const r=await send('discover',{observations,pageInstance:PAGE_INSTANCE,feed_order:C.inspectFeedOrder(document),step:1,viewportHeight:Math.max(1,Number(window.innerHeight)||800),pruned:PRUNE.pruned});if(r?.seekingCheckpoint){rememberSubmitted(observations);pruneFeed(job);}return r;},
   stopped:()=>seekStopped(initial.id)});
  if(result.stop)return;
  if(!result.stalled&&result.diagnostics?.misses===0)SEEK_KICKS=0;
  if(result.stalled&&result.diagnostics?.reason==='stalled_or_unavailable'&&SEEK_KICKS<SEEK_KICK_LIMIT){
   SEEK_KICKS++;
   await send('seekKick',{pageInstance:PAGE_INSTANCE,kick:SEEK_KICKS,limit:SEEK_KICK_LIMIT}).catch(()=>null);
   if(!await kickFeed(SEEK_KICKS,initial.id))return;
   if(S.reset)S.reset(document);
   continue;
  }
  if(result.stalled){SEEK_KICKS=0;await send('endDiscovery',{pageInstance:PAGE_INSTANCE,reason:'поиск остановился без подтверждённого продвижения',diagnostics:result.diagnostics});return;}
  if(i+1>=result.batchSize)return;
 }
}
async function discover(job){
 if(!isFeed())return;
 if(await handleObstruction(job,'разведка'))return;
 if(job.rewindPending){
  let result=await F.rewindToTop(document,window,delay);
  if(result.ok){
   const order=await C.ensureNewPosts(document,{wait:delay,stopped:async()=>{const current=await send('status');return !current||current.id!==job.id||current.paused||current.stage!=='discover';}});
   if(order.paused)return;
   if(order.status==='selected_new_posts')result=await F.rewindToTop(document,window,delay);
   result={...result,ok:Boolean(result.ok&&order.verified),feed_order:order};
  }
  await send('rewindResult',{result,pageInstance:PAGE_INSTANCE});
  noNew=0;noMove=0;
  return;
 }
 const order=C.inspectFeedOrder(document);
 if(!job.feedOrder?.verified||job.feedOrder.page_instance!==PAGE_INSTANCE||order.status==='other_order'){
  await send('feedOrderLost',{pageInstance:PAGE_INSTANCE,feed_order:order});return;
 }
 if(job.checkpointPending){await seekCheckpoint(job);return;}
 const group=job.group;
 // Bounded, user-visible interactions; no hidden endpoints or request interception.
 const nodes=C.postNodes(document);C.expandVisible(nodes,12,'post');await delay(450);
 if(await handleObstruction(job,'разведка после раскрытия'))return;
 const observations=feedObservations(group);
 const r=await send('discover',{observations,pageInstance:PAGE_INSTANCE,feed_order:C.inspectFeedOrder(document),step:1,viewportHeight:Math.max(1,Number(window.innerHeight)||800),pruned:PRUNE.pruned});
 if(r&&r.stage==='discover'){rememberSubmitted(observations);pruneFeed(job);}
 if(!r||r.stage!=='discover')return;
 if(r.seekingCheckpoint)noNew=0;else if(r.added)noNew=0;else noNew++;
 const movement=await F.advance(document,window,delay);
 if(movement.blocked){await send('obstructed',{stage:'discover',diagnostics:movement.blocked});return;}
 // 0.5.30: wait the full 1.4 s only when Facebook has not rendered anything below
 // the viewport yet; with posts already loaded ahead, a short settle is enough.
 const vhNow=Math.max(1,Number(window.innerHeight)||800);
 const ahead=feedObservations(group).filter(o=>Number.isFinite(o.top)&&o.top>=vhNow*0.6).length;
 await delay(ahead>=2?450:1400); // Facebook often loads the next feed slice asynchronously
 noMove=movement.moved?0:noMove+1;
 if(noMove===8||noMove===16){await delay(noMove===8?3000:7000);const probe=await F.advance(document,window,delay);if(probe.moved){noMove=0;noNew=0;return;}}
 if(noNew>=36||noMove>=24){
   await send('endDiscovery',{pageInstance:PAGE_INSTANCE,reason:`Недостаточно данных: без новых ${noNew}, без прокрутки ${noMove}`,
     diagnostics:{noNew,noMove,scroll:movement.tries,visibleCards:observations.filter(x=>x.visible).length,totalCards:observations.length,href:location.pathname}});
 }
}
// 0.5.34: is Facebook's "Страница сейчас недоступна" showing in the post dialog, in any visible dialog, or on the whole page?
function unavailableOnPage(){
 if(C.unavailableNotice(F.detailDialog(document,window)))return true;
 for(const {el} of F.visibleDialogs(document,window))if(C.unavailableNotice(el))return true;
 return C.unavailableNotice(document.body);
}
async function deep(job){
 const expected=job.queue[job.index];if(!expected)return;
 const actual=getPostId();
 if(job.deepPhase==='NAVIGATING'){
  if(actual!==expected)return;
  job=await send('deepReady',{id:expected});
  if(!job||job.deepPhase!=='READY')return;
 }else if(actual!==expected){
  await send('deepMismatch',{id:expected,actual:actual||null});
  return;
 }
 if(!actual)return;
 if(!['READY','EXPANDING'].includes(job.deepPhase||'')){
  job=await send('deepReady',{id:expected});
  if(!job||job.deepPhase!=='READY')return;
 }
 if(unavailableOnPage()){await send('deepUnavailable',{id:expected,cycle:-1});return;}
 if(await handleObstruction(job,'подробное извлечение'))return;
 try{
  job=await send('deepExpanding',{id:expected});
  if(!job||job.deepPhase!=='EXPANDING')return;
  // Exact publication time: Facebook shows it only in the timestamp's hover tooltip.
  let exactDate=null,hoverTries=0,fbCommentCount=null,hiddenCycles=0;
  const tryHover=async()=>{if(exactDate||hoverTries>=4)return;hoverTries++;
   try{const r=await C.hoverExactDate(C.permalinkPostRoot(document,job.group,location.href)||F.detailDialog(document,window),{wait:delay});if(r?.status==='ok')exactDate=r;}catch(_){}};
  await tryHover();
  const withDate=p=>p&&exactDate?{...p,...C.betterDate(p,exactDate)}:p;
  let combined=null,expanded=0,scrolled=0,unchanged=0,supplemental=[],settled=false,commentSort={status:'not_exposed',verified:false};
  const MAX_DETAIL_CYCLES=32;
  for(let i=0;i<MAX_DETAIL_CYCLES;i++){
   const refreshed=await send('status');if(!refreshed||refreshed.paused||refreshed.stage!=='deep'||refreshed.queue[refreshed.index]!==expected||refreshed.deepPhase==='NAVIGATING')return;
   if(i>0&&i%2===1)await tryHover(); // tooltip did not open first time (slow page): retry a few times
   const modalRoot=postDialog();
   // 0.5.34: "Страница сейчас недоступна" inside the post dialog: ask the worker to reload the tab instead of waiting out all cycles.
   if(!combined?.comments?.length&&unavailableOnPage()){await send('deepUnavailable',{id:expected,cycle:i});return;}
   const nodes=C.postNodes(document,null,{includeDialog:Boolean(modalRoot)}).filter(n=>!modalRoot||modalRoot.contains(n));
   const fallback=C.permalinkPostRoot(document,job.group,location.href);
   const sourceNodes=nodes.length?nodes:modalRoot?[modalRoot]:fallback?[fallback]:[];
   if(i===0){
    commentSort=await C.ensureAllComments(modalRoot||sourceNodes[0],{wait:delay,stopped:async()=>{const current=await send('status');return !current||current.id!==job.id||current.paused||current.stage!=='deep'||current.queue?.[current.index]!==expected;}});
    if(commentSort.paused)return;
    if(commentSort.known_incomplete){
     for(const row of currentCards(job.group,{includeDialog:Boolean(modalRoot),modalRoot}).filter(p=>p.post_id===expected))combined=C.mergePosts(combined,row,job.group);
     combined=combined||{group:job.group,post_id:expected,permalink:C.canonicalUrl(job.group,expected),post_text:'',comments:[],collector:C.collector};
     await send('deepPassEnd',{id:expected,post:withDate(combined),scrolled,expanded,coverage:{settled:true,known_incomplete:true,comment_sort:commentSort,total_completeness:'unknown'}});return;
    }
   }
   const dialogsBefore=new Set(F.visibleDialogs(document,window).map(x=>x.el));
   // One deep expansion per cycle. This avoids clicking several reply controls before
   // Facebook has finished opening the first thread UI.
   const newExpansions=C.expandVisible(sourceNodes,1,'deep');
   expanded+=newExpansions;
   await delay(i===0?1400:550);
   const ownedThread=F.commentThreadDialog(document,window,dialogsBefore);
   if(ownedThread){
    const extra=await harvestOwnedCommentDialog(ownedThread,job,expected);
    supplemental=supplemental.concat(extra.comments);
    if(extra.paused)return;
    if(extra.blocked){
     const partial=C.mergePosts(combined,{group:job.group,post_id:expected,permalink:C.canonicalUrl(job.group,expected),post_text:'',comments:supplemental,collector:C.collector},job.group);
     await send('deepPassEnd',{id:expected,post:withDate(partial),scrolled,expanded,coverage:{settled:true,known_incomplete:true,reason:'owned_reply_dialog_unresolved',total_completeness:'unknown'}});return;
    }
   }
   if(await handleObstruction(job,'подробное извлечение после раскрытия'))return;
   const activeRoot=postDialog();
   const cards=currentCards(job.group,{includeDialog:Boolean(activeRoot),modalRoot:activeRoot}).filter(p=>p.post_id===expected);
   const beforeCount=combined?.comments?.length||0;
   for(const p of cards)combined=C.mergePosts(combined,p,job.group);
   if(supplemental.length)combined=C.mergePosts(combined,{group:job.group,post_id:expected,permalink:C.canonicalUrl(job.group,expected),post_text:'',comments:supplemental,collector:C.collector},job.group);
   const newComments=(combined?.comments?.length||0)-beforeCount;
   if(combined){const progress=await send('deepProgress',{id:expected,post:withDate(combined),cycle:i,scrolled,expanded});if(progress?.paused||progress?.ignored||progress?.stage&&progress.stage!=='deep')return;}
   let movement=activeRoot?await F.advanceDetail(document,window,delay):await F.advance(document,window,delay);
   if(activeRoot&&!movement.moved&&!movement.blocked)movement=await advancePostPage(activeRoot);
   if(movement.blocked){await send('obstructed',{stage:'deep',diagnostics:{...movement.blocked,phase:'подробное извлечение: прокрутка',current_url:location.href,target_found:Boolean(activeRoot)}});return;}
   if(movement.moved)scrolled++;
   unchanged=(newComments>0||newExpansions>0||movement.moved)?0:unchanged+1;
   // 0.5.28: Facebook's own total is a patience signal, never a stop: if fewer comments are
   // collected than Facebook reports, wait longer for lazy loading before settling.
   {const n=C.facebookCommentCount(activeRoot||sourceNodes[0]);if(n!=null)fbCommentCount=Math.max(fbCommentCount??0,n);}
   const short=fbCommentCount!=null&&(combined?.comments?.length||0)<fbCommentCount;
   // 0.5.29: a hidden page (display asleep, window covered) does not lazy-load comments.
   // Record it; while comments are short, a hidden cycle never counts toward settling.
   if(document.hidden){hiddenCycles++;if(short)unchanged=0;}
   if(i>=3 && unchanged>=(short?8:3)){settled=true;break;}
   if(i<MAX_DETAIL_CYCLES-1)await delay(850);
  }
  if(!combined||combined.post_id!==expected){
   combined={group:job.group,post_id:expected,permalink:C.canonicalUrl(job.group,expected),
     post_text:'',comments:supplemental,collector:C.collector,
     warning:'Deep DOM card unavailable; preserved discovery record and merged any visible comments.'};
   // Structural-only diagnostics: no post text, author names, URLs or DOM HTML leave the page.
   const diagnostic={
    reason:'permalink_card_unresolved',
    article_count:document.querySelectorAll('[role="article"]').length,
    feed_unit_count:document.querySelectorAll('[data-pagelet^="FeedUnit_"]').length,
    post_body_count:document.querySelectorAll('[data-ad-comet-preview="message"],[data-ad-preview="message"],[data-testid="post_message"],[data-ad-rendering-role="story_message"]').length,
    detail_dialog_present:Boolean(F.detailDialog(document,window)),
    candidate_count:C.postNodes(document,null,{includeDialog:Boolean(F.detailDialog(document,window))}).length,
    observed_cycles:MAX_DETAIL_CYCLES,scrolled,expanded
   };
   await send('deepSnapshot',{post:withDate(combined),scrolled,expanded,fallback:'url_identity_existing_discovery',coverage:{diagnostic}});
   return;
  }
  const finalModal=postDialog();
  const finalNodes=C.postNodes(document,null,{includeDialog:Boolean(finalModal)}).filter(n=>(!finalModal||finalModal.contains(n))&&C.extractCard(n,job.group,location.href)?.post_id===expected);
  if(!finalNodes.length){const root=C.permalinkPostRoot(document,job.group,location.href);if(root&&C.extractCard(root,job.group,location.href)?.post_id===expected)finalNodes.push(root);}
  const remaining=C.expandVisible(finalNodes,Number.MAX_SAFE_INTEGER,'deep',true);
  const collectedCount=combined?.comments?.length||0;
  const coverage={settled,remaining_controls:remaining,known_incomplete:remaining>0,comment_sort:commentSort,
   facebook_comment_count:fbCommentCount,collected_comment_count:collectedCount,
   comment_count_gap:fbCommentCount!=null?Math.max(0,fbCommentCount-collectedCount):null,
   exact_date:exactDate?'hover_tooltip':'not_available',hover_tries:hoverTries,
   page_hidden_cycles:hiddenCycles,
   total_completeness:fbCommentCount!=null&&collectedCount>=fbCommentCount?'matches_facebook_count':'unknown'};
  if(!settled||coverage.known_incomplete){await send('deepPassEnd',{id:expected,post:withDate(combined),scrolled,expanded,coverage});return;}
  await send('deepSnapshot',{post:withDate(combined),scrolled,expanded,coverage});
 }catch(e){try{await send('deepError',{id:expected,error:String(e.message||e)});}catch{}}
}
async function tick(){if(busy)return;busy=true;let again=false;try{
 const j=await send('status');if(!j||j.paused||j.group!==groupFromURL())return;
 const cycle=j.id+'|'+(j.resumeCount||0)+'|'+(j.batchNumber||1);if(lastJobId!==cycle){noNew=0;noMove=0;lastJobId=cycle;}
 // 0.5.30: the next feed step starts right away instead of waiting for the 2.6 s timer.
 if(j.tabRole==='feed'&&j.stage==='discover'){await discover(j);again=!document.hidden;}
 else if(j.tabRole==='deep'&&j.stage==='deep')await deep(j);
 }catch(e){console.warn('FB Бур (задание сохранено):',String(e.message||e).slice(0,200));}finally{busy=false;if(again)setTimeout(tick,80);}}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
 if(msg?.type==='burPing'){reply({ready:true,version:'0.5.34.4-alpha',pruned:PRUNE.pruned,jsHeapMB:Math.round((performance?.memory?.usedJSHeapSize||0)/1048576),location:location.pathname,href:location.href,pageInstance:PAGE_INSTANCE,scrollY:Number(window.scrollY)||0,obstruction:F.obstruction(document,window),detailPost:Boolean(F.detailDialog(document,window))});return;}
 if(msg?.type==='burCheckpointGet'){const group=groupFromURL();if(!group||msg.group!==group){reply({post_id:null});return;}reply({post_id:localStorage.getItem('fb-bur-checkpoint-v3:'+group)||null});return;}
 if(msg?.type==='burCheckpointSet'){const group=groupFromURL();if(!group||msg.group!==group){reply({ok:false});return;}const key='fb-bur-checkpoint-v3:'+group;if(msg.post_id)localStorage.setItem(key,String(msg.post_id));else localStorage.removeItem(key);reply({ok:true});return;}
 if(msg?.type==='burHistoryGet'){const group=groupFromURL();if(!group||msg.group!==group){reply({ids:[]});return;}try{const raw=JSON.parse(localStorage.getItem('fb-bur-history-v1:'+group)||'[]');reply({ids:Array.isArray(raw)?raw.filter(x=>/^\d{8,30}$/.test(String(x))).slice(-50000):[]});}catch{reply({ids:[]});}return;}
 if(msg?.type==='burHistorySet'){const group=groupFromURL();if(!group||msg.group!==group){reply({ok:false});return;}try{const ids=Array.isArray(msg.ids)?msg.ids.map(String).filter(x=>/^\d{8,30}$/.test(x)).slice(-50000):[];localStorage.setItem('fb-bur-history-v1:'+group,JSON.stringify(ids));reply({ok:true,count:ids.length});}catch{reply({ok:false});}return;}
 if(msg?.type==='burWake'){reply({ready:true});setTimeout(tick,300);return;}
});
setTimeout(tick,900);setInterval(tick,2600);
})();
