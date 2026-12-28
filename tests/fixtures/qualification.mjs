import { delegatedRead, reconcile } from '../../scripts/qualification/policy.mjs';

function check(condition,label){
  if(!condition)throw new Error(label);
}
export async function exerciseDelegation(db){
  const run=sql=>db.prepare(sql).run();
  await run('CREATE TABLE q_accounts(subject TEXT PRIMARY KEY,role TEXT,active INTEGER)');
  await run('CREATE TABLE q_grants(subject TEXT,org TEXT,purpose TEXT,revoked INTEGER,starts INTEGER,expires INTEGER,PRIMARY KEY(subject,org))');
  await run('CREATE TABLE q_cases(id TEXT PRIMARY KEY,org TEXT,state TEXT,secret TEXT)');
  await run("INSERT INTO q_accounts VALUES ('r1','reviewer',1),('r2','reviewer',1)");
  await run("INSERT INTO q_grants VALUES ('r1','A','review',0,10,20),('r2','B','review',0,10,20)");
  await run("INSERT INTO q_cases VALUES ('a','A','open','private'),('b','B','open','private'),('c','A','open','private'),('d','A','open','private')");
  async function expect(action,wanted=null,{subject='r1',freshFactor=true,now=10,org='A',id,after}={}){
    const res=await delegatedRead(db,{subject,freshFactor},now,{action,org,id,after});
    check(res.headers.get('cache-control')==='private, no-store','cache');
    check(res.status===(wanted===null?404:200) && JSON.stringify(await res.json())===JSON.stringify(wanted),'scope '+action);
  }
  await expect('list',['a','c']);
  await expect('count',3);
  await expect('detail',{id:'a',state:'open'},{id:'a'});
  await expect('detail',null,{id:'b'});
  await expect('export');
  await expect('list',['b'],{org:'B',subject:'r2'});
  await expect('list',['d'],{after:'c'});
  for(const options of [{org:'B'},{subject:'r2'},{now:9},{now:20},{freshFactor:false}]){
    await expect('count',null,options);
  }
  await run("UPDATE q_grants SET revoked=1 WHERE subject='r1'");
  for(const action of ['list','count','export','detail'])await expect(action,null,{id:'d',after:'c'});
  await expect('count',1,{subject:'r2',org:'B'});
  await run("UPDATE q_accounts SET role='other' WHERE subject='r2'");
  await expect('count',null,{subject:'r2',org:'B'});
  await run("UPDATE q_accounts SET role='reviewer',active=0 WHERE subject='r2'");
  await expect('count',null,{subject:'r2',org:'B'});
  return 'verified';
}

export async function exerciseRetention(db){
  const run=sql=>db.prepare(sql).run();
  await run(`CREATE TABLE q_private(org TEXT,id TEXT,generation TEXT,owner TEXT,purpose TEXT,revision INTEGER,
    held INTEGER NOT NULL,review INTEGER NOT NULL,body TEXT,state TEXT,PRIMARY KEY(org,id))`);
  const seed="INSERT INTO q_private VALUES('A','x','v1','owner','review',2,0,10,'synthetic','live')";
  await run(seed);
  await run("INSERT INTO q_private VALUES('B','x','v1','owner','review',2,0,10,'synthetic','live')");
  const journal=new Map();
  const key=JSON.stringify(['A','x','v1']);
  const stored=new Set([key]);
  let calls=0;
  const objects={
    async remove(k){if(++calls===1)throw new Error('offline');stored.delete(k);},
    async absent(k){return !stored.has(k);}
  };
  const attempt=(org='A')=>reconcile(db,journal,objects,org,'x',15);
  const row=()=>db.prepare("SELECT body,state FROM q_private WHERE org='A'").first();
  check(await attempt()==='refused','date only');
  const receipt=Object.freeze({action:'dispose',approver:'reviewer',approved:12,purpose:'review',revision:2});
  for(const change of [{revision:1},{approved:16},{approver:'owner'},{purpose:'other'}]){
    journal.set(key,{...receipt,...change});
    check(await attempt()==='refused','invalid approval');
  }
  journal.set(key,receipt);
  check(await attempt('B')==='refused','other org');
  await run("UPDATE q_private SET held=1 WHERE org='A'");
  check(await attempt()==='refused' && calls===0 && (await row()).body==='synthetic','held');
  await run("UPDATE q_private SET held=0 WHERE org='A'");
  check(await attempt()==='failed' && (await row()).state==='failed' && stored.has(key),'failure visible');
  await run("UPDATE q_private SET held=1 WHERE org='A'");
  check(await attempt()==='refused' && calls===1 && stored.has(key),'hold blocks retry');
  await run("UPDATE q_private SET held=0 WHERE org='A'");
  check(await attempt()==='disposed' && (await row()).body===null && !stored.has(key),'retry');
  // Reload the pre-disposition row and object in isolation. The journal survives.
  await run("DELETE FROM q_private WHERE org='A'");
  await run(seed);
  stored.add(key);
  check(await attempt()==='disposed' && (await row()).body===null && !stored.has(key),'restore replay');
  check((await db.prepare("SELECT body FROM q_private WHERE org='B'").first()).body==='synthetic','other org preserved');
  return 'verified';
}
