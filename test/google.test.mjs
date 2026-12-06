import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';

function backend() {
  const properties=new Map([['ADMIN_PASSWORD','test-google-password-123']]),cache=new Map(),sent=[];
  const context=vm.createContext({
    Utilities:{getUuid:randomUUID,DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(_,text)=>[...createHash('sha256').update(text).digest()]},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>properties.get(k),setProperty:(k,v)=>properties.set(k,v),deleteProperty:k=>properties.delete(k),getProperties:()=>Object.fromEntries(properties)})},
    CacheService:{getScriptCache:()=>({get:k=>cache.get(k),put:(k,v)=>cache.set(k,v),remove:k=>cache.delete(k)})},
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>{}})},
    MailApp:{getRemainingDailyQuota:()=>100,sendEmail:msg=>sent.push(msg)},
    ContentService:{MimeType:{JSON:'json'},createTextOutput:text=>({text,setMimeType(){return this;}})}
  });
  vm.runInContext(readFileSync(new URL('../google-apps-script/Code.js',import.meta.url),'utf8'),context);
  const call=input=>JSON.parse(context.doPost({postData:{contents:JSON.stringify(input)}}).text);
  return {context,properties,sent,call};
}
test('Google backend validates participants, protects organizer and sends six balanced assignments',()=>{
  const b=backend();
  assert.equal(b.call({action:'admin'}).status,401);
  assert.equal(b.call({action:'join',name:'A',email:'bad'}).status,400);
  const token=b.call({action:'login',password:'test-google-password-123'}).data.token;
  assert.equal(b.call({action:'admin/draw',token}).status,409);
  for(let i=0;i<6;i++) assert.equal(b.call({action:'join',name:`Santa ${i}`,email:`santa${i}@example.com`}).ok,true);
  assert.equal(b.call({action:'join',name:'Seven',email:'seven@example.com'}).status,409);
  const result=b.call({action:'admin/draw',token});
  assert.equal(result.ok,true);assert.equal(b.sent.length,6);
  const state=JSON.parse(b.properties.get('SANTA_STATE'));
  const received=Object.fromEntries(state.people.map(p=>[p.id,0]));
  for(const person of state.people) {
    const ids=state.draw.assignments[person.id];
    assert.equal(ids.length,2);assert.notEqual(ids[0],ids[1]);assert.ok(!ids.includes(person.id));
    ids.forEach(id=>received[id]++);
    const mail=b.sent.find(m=>m.to===person.email);
    ids.forEach(id=>assert.ok(mail.body.includes(state.people.find(p=>p.id===id).name)));
  }
  assert.deepEqual(Object.values(received),[2,2,2,2,2,2]);
  assert.ok(!JSON.stringify(result).includes('assignments'));
  assert.equal(b.call({action:'admin/draw',token}).status,409);
  b.call({action:'admin/retry',token});assert.equal(b.sent.length,6);
  assert.deepEqual(b.call({action:'status'}).data,{count:6,drawn:true});
  b.call({action:'admin/logout',token});assert.equal(b.call({action:'admin',token}).status,401);
});
test('Google backend preserves uncertain sends and only resumes unattempted messages',()=>{
  const b=backend(); const token=b.call({action:'login',password:'test-google-password-123'}).data.token;
  for(let i=0;i<6;i++)b.call({action:'join',name:`Santa ${i}`,email:`santa${i}@example.com`});
  let calls=0;
  b.context.MailApp.sendEmail=()=>{calls++;throw new Error('Uncertain provider outcome');};
  const result=b.call({action:'admin/draw',token});
  assert.ok(result.data.people.every(p=>p.status==='review'));
  b.call({action:'admin/retry',token});assert.equal(calls,6);
  const saved=b.properties.get('SANTA_STATE');
  assert.equal(b.call({action:'admin/remove',token,id:result.data.people[0].id}).status,409);
  assert.equal(b.properties.get('SANTA_STATE'),saved);
});
test('Google backend checks sending quota before committing any draw',()=>{
  const b=backend();const token=b.call({action:'login',password:'test-google-password-123'}).data.token;
  for(let i=0;i<6;i++)b.call({action:'join',name:`Santa ${i}`,email:`santa${i}@example.com`});
  b.context.MailApp.getRemainingDailyQuota=()=>5;
  assert.equal(b.call({action:'admin/draw',token}).status,503);
  assert.equal(JSON.parse(b.properties.get('SANTA_STATE')).draw,null);
  assert.equal(b.sent.length,0);
});
test('removed participants can rejoin with corrected email details',()=>{
  const b=backend();const token=b.call({action:'login',password:'test-google-password-123'}).data.token;
  const signup=b.call({action:'join',name:'Santa',email:'typo@example.com'}).data;
  assert.equal(b.call({action:'receipt',receipt:signup.receipt}).data.joined,true);
  const person=b.call({action:'admin',token}).data.people[0];
  b.call({action:'admin/remove',token,id:person.id});
  assert.equal(b.call({action:'receipt',receipt:signup.receipt}).data.joined,false);
  assert.equal(b.call({action:'join',name:'Santa',email:'correct@example.com'}).ok,true);
});
test('organizer login accepts a ten-character password',()=>{
  const b=backend();b.properties.set('ADMIN_PASSWORD','samplepass');
  assert.equal(b.call({action:'login',password:'samplepass'}).ok,true);
  assert.equal(b.call({action:'login',password:'incorrect'}).status,401);
  b.properties.set('ADMIN_PASSWORD','short');
  assert.equal(b.call({action:'login',password:'short'}).status,503);
});
function wishParticipants(b) {
  return ['Alex','Blair','Casey'].map((name,i)=>b.call({action:'join',name,email:`wish${i}@example.com`}).data);
}
test('wish owners never receive claim data and cannot claim their own gifts',()=>{
  const b=backend(),[alex,blair]=wishParticipants(b);
  let result=b.call({action:'wishes/add',receipt:alex.receipt,title:'A nice book',description:'Hardcover please',link:'https://example.com/book'});
  assert.equal(result.ok,true);
  const ownerId=result.data.meId,itemId=result.data.lists.find(l=>l.own).items[0].id;
  const before=JSON.stringify(result.data.lists.find(l=>l.own));
  assert.equal(b.call({action:'wishes/claim',receipt:blair.receipt,ownerId,itemId,claimed:true}).ok,true);
  result=b.call({action:'wishes/list',receipt:alex.receipt});
  assert.equal(JSON.stringify(result.data.lists.find(l=>l.own)),before);
  assert.ok(!('claimed' in result.data.lists.find(l=>l.own).items[0]));
  assert.ok(!JSON.stringify(result).includes('claimedBy'));
  assert.equal(b.call({action:'wishes/claim',receipt:alex.receipt,ownerId,itemId,claimed:true}).status,403);
  assert.equal(b.call({action:'wishes/remove',receipt:alex.receipt,itemId}).ok,true);
});
test('wish permissions reject impersonation, foreign deletion and duplicate claims',()=>{
  const b=backend(),[alex,blair,casey]=wishParticipants(b);
  const added=b.call({action:'wishes/add',receipt:alex.receipt,title:'Scarf'}).data;
  const ownerId=added.meId,itemId=added.lists.find(l=>l.own).items[0].id;
  assert.equal(b.call({action:'wishes/list'}).status,401);
  assert.equal(b.call({action:'wishes/remove',receipt:blair.receipt,itemId,ownerId}).status,404);
  const claim={action:'wishes/claim',ownerId,itemId,claimed:true};
  assert.equal(b.call({...claim,receipt:blair.receipt}).ok,true);
  assert.equal(b.call({...claim,receipt:casey.receipt}).status,409);
  assert.equal(b.call({...claim,receipt:casey.receipt,claimed:false}).status,409);
  assert.equal(b.call({...claim,receipt:blair.receipt,claimed:false}).ok,true);
  assert.equal(b.call({...claim,receipt:casey.receipt}).ok,true);
  const list=b.call({action:'wishes/list',receipt:blair.receipt}).data.lists.find(l=>l.id===ownerId);
  assert.equal(list.items[0].claimed,true);assert.equal(list.items[0].mine,false);
});
test('wish links are validated and twenty long wishes fit in separate property records',()=>{
  const b=backend(),[alex]=wishParticipants(b);
  assert.equal(b.call({action:'wishes/add',receipt:alex.receipt,title:'Bad link',link:'javascript:alert(1)'}).status,400);
  assert.equal(b.call({action:'wishes/add',receipt:alex.receipt,title:' '}).status,400);
  const original=b.properties.get('SANTA_STATE');
  for(let i=0;i<20;i++)assert.equal(b.call({action:'wishes/add',receipt:alex.receipt,title:`Item ${i}`,description:'A'.repeat(1000)}).ok,true);
  assert.equal(b.call({action:'wishes/add',receipt:alex.receipt,title:'Overflow'}).status,409);
  assert.equal(b.properties.get('SANTA_STATE'),original);
  for(const [key,value] of b.properties)if(key.startsWith('WISH_'))assert.ok(Buffer.byteLength(value)<9000);
});
test('email access links are single-use, rate-limited and restore the same wishlist owner',()=>{
  const b=backend(),[alex]=wishParticipants(b);
  const original=b.call({action:'wishes/add',receipt:alex.receipt,title:'A saved wish'}).data;
  const reply=b.call({action:'access/request',email:'wish0@example.com'});
  assert.equal(reply.ok,true);assert.equal(b.sent.length,1);
  b.call({action:'access/request',email:'wish0@example.com'});assert.equal(b.sent.length,1);
  const access=decodeURIComponent(b.sent[0].body.match(/#access=([^\s]+)/)[1]);
  assert.ok(!JSON.stringify(reply).includes(access));
  const login=b.call({action:'access/finish',access}).data;
  assert.equal(b.call({action:'access/finish',access}).status,401);
  assert.equal(b.call({action:'wishes/list',receipt:alex.receipt}).status,401);
  const restored=b.call({action:'wishes/list',receipt:login.receipt}).data;
  assert.equal(restored.meId,original.meId);assert.equal(restored.lists.find(l=>l.own).items[0].title,'A saved wish');
  assert.equal(b.call({action:'access/request',email:'unknown@example.com'}).data.message,reply.data.message);
  assert.equal(b.sent.length,1);
});
