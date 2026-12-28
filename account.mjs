// Client-only Google sign-in and private, per-UID Firestore preferences.
import {artistKey,artworkURLs,artworkProvider} from './data.mjs';
import {cleanNegative,pruneNegatives} from './recommendation.mjs';
import {HOSTED} from './runtime.mjs';
const SDK='https://www.gstatic.com/firebasejs/13.5.1/';
export function cleanArtwork(a){
 const id=String(a?.id??''),urls=artworkURLs(id,a?.image,a?.source);
 if(!urls)return null;
 const {museum,image,source}=urls;
 if(image.length>1000||source.length>1000)return null;
 return {id,title:String(a.title||'Untitled').slice(0,500),artist:String(a.artist||'Unknown artist').slice(0,200),date:String(a.date||'').slice(0,100),image,source,width:Number(a.width)||0,height:Number(a.height)||0,museum,license:'CC0'};
}
// Firebase records already contain a server timestamp. Keep it in memory
// for ordering, but never add private/timestamp fields to the artwork schema.
export function likedTime(value){
 const ms=typeof value?.toMillis==='function'?value.toMillis():value instanceof Date?value.getTime():value;
 return Number.isFinite(ms)&&ms>0?ms:0;
}
export function recentLikes(likes){
 return Object.values(likes||{}).reverse().sort((a,b)=>likedTime(b.likedAt)-likedTime(a.likedAt));
}
export function readAccountLikes(snap){
 return Object.fromEntries(snap.docs.map(d=>{
  const value=d.data({serverTimestamps:'estimate'}),a=cleanArtwork(value.art);
  return a&&d.id===a.id?[a.id,{...a,likedAt:likedTime(value.updatedAt)}]:null;
 }).filter(Boolean));
}
const LESS_LIMIT=100,LESS_TAG_LIMIT=12;
export function cleanAccountNegative(raw,now=Date.now()){
 const cleaned=cleanNegative(raw,now);
 if(!cleaned||!Number.isSafeInteger(cleaned.at)||!artworkProvider(cleaned.id))return null;
 return {...cleaned,tags:cleaned.tags.slice(0,LESS_TAG_LIMIT)};
}
export function readAccountLess(snap,now=Date.now()){
 const records=Object.fromEntries(snap.docs.map(d=>{
  const value=d.data();
  // Up to five minutes of client clock skew is accepted by rules. Do not let future times poison the local rank.
  if(!Number.isSafeInteger(value.at)||value.at>now+300000)return null;
  const clean=cleanAccountNegative({...value,at:Math.min(value.at,now)},now);
  return clean&&d.id===clean.id?[clean.id,clean]:null;
 }).filter(Boolean));
 return pruneNegatives(records,now);
}
export function followId(name){let key=artistKey(name);return key?encodeURIComponent(key).slice(0,500):null;}
export async function accountSession(options){
 const {onState}=options;
 const state=(phase,displayName='')=>onState({phase,displayName});
 const configResponse=await fetch(HOSTED?'./user-config.json':'/api/user-config',{cache:'no-store'});
 if(!configResponse.ok){state('unconfigured');return null;}
 const cfg=await configResponse.json();
 if(!cfg.projectId||cfg.projectId==='yohaku-2964c'||!cfg.apiKey||!cfg.authDomain||!cfg.appId){state('unconfigured');return null;}
 const [appSDK,aSDK,fSDK]=await Promise.all([import(SDK+'firebase-app.js'),import(SDK+'firebase-auth.js'),import(SDK+'firebase-firestore.js')]);
 const {appCheckSiteKey,...firebaseConfig}=cfg;const app=appSDK.initializeApp(firebaseConfig,'yohaku-users');
 if(HOSTED&&typeof appCheckSiteKey==='string'&&appCheckSiteKey){
  try{const ac=await import(SDK+'firebase-app-check.js');const check=ac.initializeAppCheck(app,{provider:new ac.ReCaptchaEnterpriseProvider(appCheckSiteKey),isTokenAutoRefreshEnabled:true});ac.getToken(check).then(()=>document.body.dataset.appCheck='verified').catch(()=>document.body.dataset.appCheck='unavailable');}
  catch{document.body.dataset.appCheck='unavailable';}
 }
 const auth=aSDK.getAuth(app),db=fSDK.getFirestore(app);
 await aSDK.setPersistence(auth,aSDK.browserLocalPersistence);
 return accountPreferencesSession(options,{authSDK:aSDK,fs:fSDK,auth,db});
}
export function accountPreferencesSession({onState,onData,guestData,onError},{authSDK,fs,auth,db}){
 let active=null,ready=false,epoch=0,unsub=[],mergeGuest=false;
 const state=(phase,displayName='')=>onState({phase,displayName});
 const stop=()=>{for(const f of unsub)f();unsub=[];ready=false;};
 const col=(uid,key)=>fs.collection(db,'users',uid,key);
 const maps={likes:{},follows:{},less:{}};
 const readLikes=readAccountLikes;
 const readFollows=snap=>Object.fromEntries(snap.docs.map(d=>d.data().name).filter(n=>typeof n==='string'&&artistKey(n)).map(n=>[artistKey(n),{name:n}]));
 const emit=()=>onData({...maps.likes},{...maps.follows},{...maps.less});
 authSDK.onAuthStateChanged(auth,async(user)=>{
  const token=++epoch;stop();active=user;maps.likes={};maps.follows={};maps.less={};
  if(!user){mergeGuest=false;state('guest');onData(null,null,null);return;}
  // Immediately clear any previous account's UI; never persist account data in guest storage.
  state('loading',user.displayName||'');onData({},{},{});
  try{
   const uid=user.uid,L=col(uid,'likes'),F=col(uid,'follows'),N=col(uid,'less'),NQ=fs.query(N,fs.orderBy('updatedAt','desc'),fs.limit(LESS_LIMIT));
   const [ls,fl,nl]=await Promise.all([fs.getDocs(L),fs.getDocs(F),fs.getDocs(NQ)]);
   if(token!==epoch)return;
   maps.likes=readLikes(ls);maps.follows=readFollows(fl);maps.less=readAccountLess(nl);
   await fs.setDoc(fs.doc(db,'users',uid),{schemaVersion:1,updatedAt:fs.serverTimestamp()},{merge:true});
   if(token!==epoch)return;
   if(mergeGuest){
    const guest=guestData(),ops=[];
    for(const a of Object.values(guest.likes||{})){const clean=cleanArtwork(a);if(clean&&!maps.likes[clean.id])ops.push([fs.doc(L,clean.id),{art:clean,updatedAt:fs.serverTimestamp()}]);}
    for(const x of Object.values(guest.follows||{})){const n=String(x.name||'').slice(0,200),id=followId(n);if(id&&!maps.follows[artistKey(n)])ops.push([fs.doc(F,id),{name:n,updatedAt:fs.serverTimestamp()}]);}
    // Guest less preferences are copied only on explicit sign-in. The bounded initial snapshot
    // may not include older account records, so check any absent ID before creating it.
    const negatives=Object.values(pruneNegatives(guest.less||{})).map(a=>cleanAccountNegative(a)).filter(a=>a&&!maps.less[a.id]);
    for(let i=0;i<negatives.length;i+=10){
     if(token!==epoch)return;
     const candidates=negatives.slice(i,i+10),refs=candidates.map(a=>fs.doc(N,a.id));
     const prior=await Promise.all(refs.map(r=>fs.getDoc(r)));
     if(token!==epoch)return;
     for(let j=0;j<refs.length;j++)if(!prior[j].exists())ops.push([refs[j],{...candidates[j],updatedAt:fs.serverTimestamp()}]);
    }
    for(let i=0;i<ops.length;i+=400){if(token!==epoch)return;const batch=fs.writeBatch(db);for(const [ref,data] of ops.slice(i,i+400))batch.set(ref,data);await batch.commit();}
    const [newL,newF,newN]=await Promise.all([fs.getDocs(L),fs.getDocs(F),fs.getDocs(NQ)]);if(token!==epoch)return;maps.likes=readLikes(newL);maps.follows=readFollows(newF);maps.less=readAccountLess(newN);
   }
   mergeGuest=false;ready=true;emit();state('signed-in',user.displayName||'');
   const report=e=>{if(token===epoch)onError(e);};
   unsub.push(fs.onSnapshot(L,s=>{if(token===epoch){maps.likes=readLikes(s);emit();}},report),fs.onSnapshot(F,s=>{if(token===epoch){maps.follows=readFollows(s);emit();}},report),fs.onSnapshot(NQ,s=>{if(token===epoch){maps.less=readAccountLess(s);emit();}},report));
  }catch(e){if(token===epoch){state('error',user.displayName||'');onError(e);}}
 },onError);
 const change=async(key,id,value)=>{
  if(!active||!ready)throw Error('account not ready');
  const ref=fs.doc(col(active.uid,key),id);
  if(value===null)await fs.deleteDoc(ref);else await fs.setDoc(ref,{...value,updatedAt:fs.serverTimestamp()});
 };
 return {
  signIn:async()=>{mergeGuest=true;try{await authSDK.signInWithPopup(auth,new authSDK.GoogleAuthProvider());}catch(e){mergeGuest=false;throw e;}},
  signOut:()=>authSDK.signOut(auth),
  setLike:(art,yes)=>{const a=cleanArtwork(art);if(!a)throw Error('invalid artwork');return change('likes',a.id,yes?{art:a}:null);},
  setLess:(negative,yes)=>{
   const id=String(negative?.id??'');if(!artworkProvider(id))throw Error('invalid artwork');
   if(!yes)return change('less',id,null);
   const clean=cleanAccountNegative(negative);if(!clean)throw Error('invalid recommendation preference');
   return change('less',id,clean);
  },
  setFollow:(name,yes)=>{const n=String(name||'').slice(0,200),id=followId(n);if(!id)throw Error('invalid artist');return change('follows',id,yes?{name:n}:null);}
 };
}
