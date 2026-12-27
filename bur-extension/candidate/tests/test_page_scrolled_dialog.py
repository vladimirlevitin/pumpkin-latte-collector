"""0.5.34.4: narrow window (live 27.12.2026): the post dialog overflows into the page and the PAGE scrolls.
Threads load five at a time near the bottom; the real content.js must collect all 38 and keep the post identity."""
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
post_id='1700000000000001'
path='/groups/sort-fixture/posts/'+post_id+'/'
url='https://www.facebook.com'+path
html='''<!doctype html><body style="margin:0">
 <div role="dialog" style="height:630px;overflow:visible"><div role="dialog" aria-modal="true" style="height:566px;overflow:visible"><h2>Публикация Fixture Author</h2>
 <div role="article" id="card"><div id="post"><a href="/groups/sort-fixture/posts/1700000000000001/">Date</a><div data-ad-preview="message" style="height:500px">Which place in the city do you recommend to friends? Long verified post body for the fixture.</div>
 <div role="button" aria-label="Комментировать публикацию Fixture6263, 38 комментариев">38</div></div><div id="thread"></div></div><div contenteditable="true" role="textbox"></div></div></div></body>'''
setup='''()=>{
  const thread=document.querySelector('#thread');let n=0;
  const add=k=>{while(k--&&n<38){n++;thread.insertAdjacentHTML('beforeend','<div role="article" style="height:200px"><a href="/profile.php?id=12345678">Fixture Author</a><div data-testid="comment_message">Comment '+n+'</div><a href="/groups/sort-fixture/posts/1700000000000001/?comment_id='+(90000000+n)+'">time</a></div>');}};
  add(10);addEventListener('scroll',()=>{if(scrollY+innerHeight>document.documentElement.scrollHeight-400)add(5);});
  window.testJob={id:'page-scroll',stage:'deep',tabRole:'deep',group:'sort-fixture',paused:false,queue:['1700000000000001'],index:0,deepPhase:'READY'};
  window.snapshots=[];window.passEnds=0;window.persisted=null;window.lost=0;window.bad=[];
  const persist=post=>window.persisted=FBBurCore.mergePosts(window.persisted,post,'sort-fixture');
  window.chrome={runtime:{onMessage:{addListener(){}},sendMessage:async msg=>{
   if(msg.type==='status')return {ok:true,result:window.testJob};
   if(msg.type==='deepReady'||msg.type==='deepExpanding'){window.testJob.deepPhase=msg.type==='deepReady'?'READY':'EXPANDING';return {ok:true,result:window.testJob};}
   if(msg.type==='deepProgress'){persist(msg.post);if(!BurFeedScroll.detailDialog(document,window))window.lost++;return {ok:true,result:{captured:true,stage:'deep'}};}
   if(msg.type==='deepPassEnd'){persist(msg.post);window.passEnds++;window.testJob.deepPhase='READY';return {ok:true,result:{continue:true}};}
   if(msg.type==='deepSnapshot'){persist(msg.post);window.snapshots.push(msg);window.testJob.paused=true;return {ok:true,result:{ok:true}};}
   if(msg.type==='deepError'||msg.type==='obstructed')window.bad.push(msg);
   return {ok:true,result:{ready:true}};
  }}};
 }'''
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True);page=browser.new_page(viewport={'width':628,'height':630})
 page.route('**/*',lambda r:r.fulfill(status=200,content_type='text/html; charset=utf-8',body=html) if r.request.is_navigation_request() else r.abort())
 page.goto(url)
 for file in ['core.js','feed-scroll.js']:page.evaluate((root/file).read_text(encoding='utf-8'))
 page.evaluate(setup)
 source=(root/'content.js').read_text(encoding='utf-8')
 source=source.replace('const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));','const delay=ms=>new Promise(resolve=>setTimeout(resolve,Math.min(ms,30)));').replace('setTimeout(tick,900)','setTimeout(tick,0)').replace('setInterval(tick,2600)','setInterval(tick,20)')
 page.evaluate(source)
 page.wait_for_function('window.snapshots.length===1||window.bad.length',timeout=60000)
 data=page.evaluate('({bad:window.bad,ids:(window.persisted?.comments||[]).map(c=>c.id),post:window.persisted?.post_id,passes:window.passEnds,lost:window.lost,coverage:window.snapshots[0]?.coverage,fallback:window.snapshots[0]?.fallback||null})')
 assert not data['bad'],data
 assert data['post']==post_id and not data['fallback'],data
 assert set(data['ids'])=={str(90000000+i) for i in range(1,39)},(len(data['ids']),data)
 assert data['lost']>0,('fixture must reproduce the box leaving the viewport',data)
 assert data['coverage']['facebook_comment_count']==38 and data['coverage']['total_completeness']=='matches_facebook_count',data
 browser.close()
print('PASS page-scrolled post dialog: all 38 lazily loaded threads collected, dialog kept after its box leaves the viewport')
