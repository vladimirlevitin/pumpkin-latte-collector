'use strict';
const assert=require('node:assert/strict'),f=require('./worker-fixture.cjs')();
const {spawn,extCall,tabs,makePost:p,feedSender,deepSender,deepAll,posts}=f;
const comment=n=>({id:'comment-'+n,text:'Persisted comment '+n});
const message=ids=>({id:p(10).post_id,post:{...p(10),comments:ids.map(comment)}});
(async()=>{
 spawn();await extCall('start',{tabId:5,url:tabs.get(5).url,options:{maxPosts:5}});await f.rewind();await extCall('discover',{posts:[10,9,8,7,6].map(p),step:1},feedSender());
 let j=await extCall('status');await extCall('deepExpanding',{id:j.queue[j.index]},deepSender(j));
 const wrong=await extCall('deepProgress',message([99]),feedSender());assert.equal(wrong.ignored,true);
 await extCall('deepProgress',message([1]),deepSender(j));j=await extCall('status');assert.equal(j.index,0);assert.equal(j.deepDone,0);
 await extCall('pause');const paused=await extCall('deepProgress',message([1,2]),deepSender(j));assert.equal(paused.paused,true);
 assert.equal(posts.get('backpackIL|post:'+p(10).post_id).comments.length,2);
 spawn();await extCall('resume',{tabId:5,url:tabs.get(5).url});j=await extCall('status');
 await extCall('deepExpanding',{id:j.queue[j.index]},deepSender(j));
 await extCall('deepPassEnd',{...message([3]),scrolled:1,coverage:{settled:false,remaining_controls:1,known_incomplete:true}},deepSender(j));
 j=await extCall('status');assert.equal(j.deepPhase,'READY');assert.equal(j.index,0);assert.equal(j.deepDone,0);
 assert.equal(posts.get('backpackIL|post:'+p(10).post_id).comments.length,3);
 for(let i=0;i<3;i++){
  j=await extCall('status');await extCall('deepExpanding',{id:j.queue[j.index]},deepSender(j));
  await extCall('deepPassEnd',{...message([3]),scrolled:0,coverage:{settled:false,remaining_controls:1,known_incomplete:true}},deepSender(j));
 }
 // 0.5.34.2: no pause — the post becomes a Deep error, comments stay, the next post starts.
 j=await extCall('status');assert.equal(j.stage,'deep');assert.equal(j.paused,false);assert.equal(j.index,1);assert.equal(j.deepErrors,1);
 let row=posts.get('backpackIL|post:'+p(10).post_id);assert.equal(row.comments.length,3);assert.match(row.deep.error,/discussion_not_expanded/);
 assert.equal((await extCall('archiveStatus',{group:j.group})).tail,null);
 await deepAll();j=await extCall('status');assert.equal(j.stage,'exporting');
 const done=async n=>extCall('exportComplete',{batchNumber:1,sessionId:j.id,sha256:String(n).repeat(64),downloadId:20+n,filename:'b'+n+'.json'},{tab:{id:j.exportTabId,url:'chrome-extension://test/export.html'},url:'chrome-extension://test/export.html'});
 await done(1);j=await extCall('status');assert.equal(j.stage,'deep','one automatic retry');assert.deepEqual(j.queue,[p(10).post_id]);
 await extCall('deepExpanding',{id:j.queue[0]},deepSender(j));
 await extCall('deepPassEnd',{...message([4]),scrolled:0,coverage:{settled:true,known_incomplete:true}},deepSender(j));
 j=await extCall('status');assert.equal(j.stage,'exporting');
 await done(2);j=await extCall('status');assert.equal(j.stage,'exporting');assert.equal(j.paused,false);assert.deepEqual(j.autoSkipped,[p(10).post_id]);
 row=posts.get('backpackIL|post:'+p(10).post_id);assert.equal(row.comments.length,4);assert.equal(row.deep.skipped_auto,true);
 await done(3);j=await extCall('status');assert.equal(j.batchNumber,2);assert.equal(j.stage,'discover');
 console.log('PASS durable Deep snapshots, foreign sender rejection, pause/restart retention, multi-pass continuation without index advance, no-gain post skipped without a pause and final union of virtualized comment slices');
})().catch(error=>{console.error(error);process.exitCode=1;});
