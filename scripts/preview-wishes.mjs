// Disposable local browser QA. No production records or real email sends.
import { createApp } from '../server.mjs';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
const app=createApp({password:randomBytes(24).toString('hex'),dbPath:':memory:',origin:'http://localhost:3001'});
const owner=randomUUID(),wish=randomUUID();
app.db.prepare('INSERT INTO participants VALUES (?,?,?,?)').run(owner,'Taylor (demo)','taylor@example.com',createHash('sha256').update(randomUUID()).digest('hex'));
app.db.prepare('INSERT INTO wish_properties VALUES (?,?)').run(`WISH_${owner}_${wish}`,JSON.stringify({id:wish,title:'A cozy winter scarf',description:'Forest green or cream. Something soft for chilly walks.',link:'https://example.com/scarf',createdAt:new Date().toISOString(),claimedBy:null}));
const others=['Jordan','Riley','Morgan','Casey'].map(name=>{
  const id=randomUUID();app.db.prepare('INSERT INTO participants VALUES (?,?,?,?)').run(id,name,`${name.toLowerCase()}@example.com`,createHash('sha256').update(randomUUID()).digest('hex'));return id;
});
const claimedWish=randomUUID();
app.db.prepare('INSERT INTO wish_properties VALUES (?,?)').run(`WISH_${owner}_${claimedWish}`,JSON.stringify({id:claimedWish,title:'A ceramic coffee mug',description:'Something handmade, in a warm neutral color.',link:'',createdAt:new Date().toISOString(),claimedBy:others[0]}));
app.server.listen(3001,'127.0.0.1',()=>console.log('Disposable wishlist preview: http://localhost:3001'));
