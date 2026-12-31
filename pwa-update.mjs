// Check for releases without interrupting a painting. A waiting worker is
// activated only at an explicit refresh (or before initial feed rendering).
export function createPwaUpdater(sw,{reload=()=>location.reload(),online=()=>navigator.onLine,clock=Date.now,checkInterval=30000,activationTimeout=3000}={}){
 if(!sw)return null;
 let registration=null,registering=null,checking=null,lastCheck=-Infinity,controller=sw.controller,changed=false,reloading=false;
 sw.addEventListener('controllerchange',()=>{
  const next=sw.controller;
  if(controller&&next&&controller!==next)changed=true;
  controller=next;
 });
 function register(){
  if(!registering)registering=sw.register('./sw.js',{updateViaCache:'none'}).then(r=>(registration=r)).catch(()=>null).finally(()=>{if(!registration)registering=null;});
  return registering;
 }
 function check(){
  if(!online())return Promise.resolve(registration);
  if(checking)return checking;
  if(registration&&clock()-lastCheck<checkInterval)return Promise.resolve(registration);
  checking=register().then(async r=>{
   if(!r)return null;
   if(clock()-lastCheck>=checkInterval){
    lastCheck=clock();
    try{await r.update();}catch{} // Offline or a failed install: keep the running release.
   }
   return r;
  }).finally(()=>{checking=null;});
  return checking;
 }
 async function activateReady(valid=()=>true){
  if(reloading)return true;
  if(!online()||!valid())return false;
  const r=registration;
  if(!changed&&sw.controller&&r){
   // First-time registration must never trigger a redundant reload.
   const waiting=r.waiting;
   if(waiting){
    const previous=sw.controller;
    let listener,timer;
    const adopted=new Promise(resolve=>{
     const finish=()=>{clearTimeout(timer);sw.removeEventListener('controllerchange',listener);resolve();};
     listener=()=>{if(sw.controller&&sw.controller!==previous)finish();};
     sw.addEventListener('controllerchange',listener);
     timer=setTimeout(finish,activationTimeout);
    });
    try{waiting.postMessage({type:'YOH_AKU_ACTIVATE'});}catch{}
    await adopted;
   }
  }
  if(changed&&valid()&&online()){
   reloading=true;reload();return true;
  }
  return false;
 }
 return {check,activateReady,refresh:(valid=()=>true)=>{
  // Never make the regular refresh wait for a remote update check or worker
  // installation. If the complete release isn't ready, use it next time.
  check();
  return activateReady(valid);
 }};
}
