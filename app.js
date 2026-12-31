import {createPwaUpdater} from './pwa-update.mjs?v=1';
import {shuffle,normalize,unique,artistKey,discoverEligible} from './data.mjs';
import {attachArtworkGestures} from './gestures.mjs';
import {makeIndex,recommendBatch,artistQuery,isUkiyoeQuery,artistMatchKey,pruneNegatives,effectiveNegatives} from './recommendation.mjs';
import {pruneViews,rememberView,visibleCard} from './view-history.mjs';
import {HOSTED,museumArtists,museumPage,hostedCandidates,reserveCandidates} from './hosting-catalog.mjs';
import {accountSession,recentLikes} from './account.mjs?v=18';
import {extraArtistPage,extraArtists} from './museum-extra.mjs';
import {catalogSearchIndex,rankKeyword,searchMuseum,hasMovementKeyword} from './artwork-search.mjs?v=18';
import {captureView,restoreScroll,artistBackLabel,animateTop} from './navigation.mjs';
const el=id=>document.getElementById(id),feed=el('feed'),status=el('status'),more=el('more'),main=el('scroll-area'),pull=el('pull');
const pwaUpdater=location.protocol!=='file:'?createPwaUpdater(navigator.serviceWorker):null;
pwaUpdater?.check();
function loadLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function writeLocal(key,data){try{localStorage.setItem(key,JSON.stringify(data));}catch{}}
let liked=loadLocal('yohaku:likes:v1',loadLocal('yohaku:saved:v1',{})),followed=loadLocal('yohaku:artists:v1',{}),tab='discover',generation=0,state=null,seed=[],previous=new Set(),artistGeneration=0,activeArtist=null;
const VIEW_KEY='yohaku:views:v1',NEGATIVE_KEY='yohaku:less:v1';let viewed=pruneViews(loadLocal(VIEW_KEY,{})),negative=pruneNegatives(loadLocal(NEGATIVE_KEY,{})),lastVisible=null,viewFrame=0;
function currentViews(){viewed=pruneViews(Object.fromEntries(viewed));return viewed;}
function currentNegative(){negative=pruneNegatives(negative);if(['guest','unconfigured'].includes(accountPhase))guestLess=negative;return Object.values(negative);}
function excluded(){return new Set([...Object.keys(liked),...currentNegative().map(a=>a.id)]);}
function recordVisible(force=false){
 if((document.hidden&&!force)||el('detail').open||el('account-dialog').open||el('less-dialog').open)return;
 const expanded=el('gallery-viewer').open;
 if(!expanded&&(tab!=='discover'||refreshing||restoringView))return;
 const root=expanded?el('viewer-scroll'):main,list=expanded?el('viewer-feed'):feed;
 const card=visibleCard(list.querySelectorAll('.card[data-id]'),root),id=card?.dataset.id;
 if(!id||(id===lastVisible&&viewed.has(id)))return;
 lastVisible=id;viewed=rememberView(viewed,id);writeLocal(VIEW_KEY,Object.fromEntries(viewed));
}
function scheduleView(){if(!viewFrame)viewFrame=requestAnimationFrame(()=>{viewFrame=0;recordVisible();preloadDiscoverImages();});}
document.addEventListener('visibilitychange',()=>{if(document.hidden)recordVisible(true);else scheduleView();});
window.addEventListener('pagehide',()=>recordVisible(true));
window.addEventListener('storage',e=>{if(e.key===VIEW_KEY){const other=pruneViews(loadLocal(VIEW_KEY,{}));for(const [id,t] of other)if(t>(viewed.get(id)||0))viewed.set(id,t);currentViews();}else if(e.key===NEGATIVE_KEY){guestLess=pruneNegatives(loadLocal(NEGATIVE_KEY,{}));if(['guest','unconfigured'].includes(accountPhase)){negative=guestLess;updateLessButtons();rerankAfterPreferenceSync();}}});
let account=null,accountPhase='loading',accountName='',guestLikes=liked,guestFollows=followed,guestLess=negative,accountEpoch=0,initialAccountReady;
const initialAccountSettled=new Promise(resolve=>{initialAccountReady=resolve;});
let prioritySent=new Set();
async function requestPriority(id){if(HOSTED)return;id=String(id);if(!/^\d{1,20}$/.test(id)||prioritySent.has(id))return;prioritySent.add(id);try{const r=await fetch('/api/priority?id='+encodeURIComponent(id),{method:'POST'});if(!r.ok)prioritySent.delete(id);}catch{prioritySent.delete(id);}}
async function queueRecentLikes(){for(const art of recentLikes(liked).slice(0,8))await requestPriority(art.id);}
function accountError(){el('announce').textContent='계정 동기화에 실패했어요. 다시 로그인해 주세요.';el('account-message').textContent='동기화 연결을 확인해 주세요.';}
function accountState({phase,displayName}){
 const previous=accountPhase;accountPhase=phase;accountName=displayName;
 if(previous!==phase)accountEpoch++;
 if(phase!=='loading')initialAccountReady();
 el('account-button').dataset.signedIn=String(phase==='signed-in');el('account-button').setAttribute('aria-label',phase==='signed-in'?'\uacc4\uc815':'Google \ub85c\uadf8\uc778');
 updateLessButtons();renderAccount();if(phase==='signed-in'&&previous!==phase)rerankAfterPreferenceSync();
}
function renderAccount(){const b=el('account-action');b.disabled=['loading','unconfigured'].includes(accountPhase)||!account;const signed=['signed-in','error'].includes(accountPhase);b.textContent=signed?'로그아웃':'Google로 로그인';el('account-message').textContent=accountPhase==='unconfigured'?'계정 기능을 연결하는 중이에요. 지금은 기기 내 저장을 이용해요.':accountPhase==='loading'?'계정 정보를 불러오고 있어요.':signed?(accountName||'Google 계정')+(accountPhase==='error'?' · 동기화 실패':' · 좋아요, 관심 작가, 덜 추천하기가 동기화돼요.'):'Google 로그인 시 이 기기의 좋아요, 관심 작가, 덜 추천하기를 계정에 추가해요.';}
function applyAccountData(l,f,n){
 const old=Object.keys(negative).sort().join('|');
 if(l===null){liked=guestLikes;followed=guestFollows;negative=effectiveNegatives(guestLess,null);}
 else{liked=l;followed=f;negative=effectiveNegatives(guestLess,n||{});}
 updateLikes();updateFollows();updateLessButtons();
 if(tab==='collection')renderCollection();else if(tab==='artists'&&searchMode==='artist'&&!searchQuery)renderArtists();
 if(accountPhase==='signed-in')queueRecentLikes();
 if(old!==Object.keys(negative).sort().join('|')&&accountPhase!=='loading')rerankAfterPreferenceSync();
}
const PAGE=24,BATCH=6;let total=3964,printTotal=601;const known=new Map();let recommendation=null,searchQuery='',searchResults=[],searchGeneration=0,searchController=null,searchTimer=null,searchMode='artist',artworkQuery='',artworkState=null;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
new ResizeObserver(()=>document.documentElement.style.setProperty('--feed-height',main.clientHeight+'px')).observe(main);
function remember(arts){for(const a of arts)known.set(a.id,a);return arts;}
function updateLikes(){for(const b of document.querySelectorAll('.like')){const yes=Boolean(liked[b.dataset.id]);b.setAttribute('aria-pressed',String(yes));b.setAttribute('aria-label',yes?'좋아요 취소':'좋아요');}}
function updateLessButtons(){for(const b of document.querySelectorAll('.less-recommend')){const yes=Boolean(negative[b.dataset.id]);b.disabled=['loading','error'].includes(accountPhase);b.setAttribute('aria-pressed',String(yes));b.setAttribute('aria-label',yes?'\ucd94\ucc9c \uc904\uc774\uae30 \ucde8\uc18c':'\uc774 \uc791\ud488 \ub35c \ucd94\ucc9c\ud558\uae30');b.title=b.getAttribute('aria-label');}}
function followKey(name){const key=artistKey(name),match=artistMatchKey(name);return key&&(Object.keys(followed).find(k=>artistMatchKey(k)===match)||key);}
function updateFollows(){for(const b of document.querySelectorAll('.follow')){const yes=Boolean(followed[followKey(b.dataset.name)]);b.setAttribute('aria-pressed',String(yes));b.setAttribute('aria-label',b.dataset.name+(yes?' 팔로우 취소':' 팔로우'));b.textContent=yes?'팔로잉':'＋ 팔로우';}}
function like(art,item,force=false){if(accountPhase==='loading'||accountPhase==='error')return;const was=Boolean(liked[art.id]);if(was&&!force)delete liked[art.id];else if(!was)liked[art.id]={...art,likedAt:Date.now()};if(accountPhase==='signed-in'){if(was!==Boolean(liked[art.id]))account.setLike(art,Boolean(liked[art.id])).catch(accountError);}else{guestLikes=liked;writeLocal('yohaku:likes:v1',liked);}if(!was&&liked[art.id])requestPriority(art.id);updateLikes();el('announce').textContent=liked[art.id]?'좋아요 표시됨':'좋아요 취소됨';if(liked[art.id]&&item){const f=item.querySelector('.heart-flash');f.classList.remove('show');void f.offsetWidth;f.classList.add('show');}if(tab==='collection'&&was!==Boolean(liked[art.id]))renderCollection();}
function toggleFollow(art){if(accountPhase==='loading'||accountPhase==='error')return;const key=followKey(art.artist);if(!key)return;const storedName=followed[key]?.name||art.artist;if(followed[key])delete followed[key];else followed[key]={name:art.artist,art};if(accountPhase==='signed-in')account.setFollow(storedName,Boolean(followed[key])).catch(accountError);else{guestFollows=followed;writeLocal('yohaku:artists:v1',followed);}updateFollows();el('announce').textContent=followed[key]?art.artist+' 팔로우':'팔로우 취소';if(tab==='artists'&&searchMode==='artist'&&!searchQuery)renderArtists();}
function detail(art){const d=el('detail-content');d.replaceChildren();const img=node('img');img.src=art.image;img.alt=art.title;d.append(img,node('h2',art.title),node('p',[art.artist,art.date].filter(Boolean).join(' · ')),node('p',art.museum+' · CC0'));const a=node('a','미술관 원본 정보 보기');a.href=art.source;a.target='_blank';a.rel='noopener noreferrer';d.append(a);el('detail').showModal();}
// Start the visible image first, and keep a small bounded rolling window of
// upcoming images in flight. Do not depend on mobile browser lazy-load heuristics.
const discoverImageLoaders=new WeakMap(),discoverImageActive=new Set();
const IMAGE_LOOKAHEAD=5,IMAGE_INFLIGHT=4;
function preloadDiscoverImages(reconnect=false){
 if(tab!=='discover'||refreshing||restoringView||document.hidden)return;
 const first=feed.firstElementChild;
 if(!first||!first.classList.contains('card'))return;
 const height=first.getBoundingClientRect().height;
 if(height<=0)return;
 const at=Math.max(0,Math.min(feed.children.length-1,Math.round((main.getBoundingClientRect().top-first.getBoundingClientRect().top)/height)));
 for(const c of discoverImageActive){
  if(!c.isConnected){discoverImageLoaders.get(c)?.pause();continue;}
  const y=c.getBoundingClientRect().top-main.getBoundingClientRect().top;
  if(y < -2*height || y > (IMAGE_LOOKAHEAD+1)*height)discoverImageLoaders.get(c)?.pause();
 }
 const current=feed.children[at];
 discoverImageLoaders.get(current)?.start('high',reconnect);
 if(!navigator.onLine)return;
 for(let offset=1;offset<=IMAGE_LOOKAHEAD;offset++){
  if(discoverImageActive.size>=IMAGE_INFLIGHT)break;
  const c=feed.children[at+offset];if(c)discoverImageLoaders.get(c)?.start('low',reconnect);
 }
 if(at>0&&discoverImageActive.size<IMAGE_INFLIGHT)discoverImageLoaders.get(feed.children[at-1])?.start('low',reconnect);
}
function card(art,{large=false}={}){const item=el('art-template').content.firstElementChild.cloneNode(true),img=item.querySelector('.painting'),amb=item.querySelector('.ambient-image'),surface=item.querySelector('.art-image');
 item.dataset.id=art.id;const indicator=item.querySelector('.image-loading'),error=item.querySelector('.image-error');const discover=tab==='discover'&&!large;let attempts=0,timer=0,watchdog=0,started=false,finished=false,retryAt=0;
 const loadImage=(priority='auto')=>{started=true;finished=false;indicator.hidden=false;error.hidden=true;img.style.visibility='hidden';surface.setAttribute('aria-busy','true');
  if(discover){discoverImageActive.add(item);img.loading='eager';img.fetchPriority=priority;}
  img.src=art.image;
  if(discover){clearTimeout(watchdog);watchdog=setTimeout(()=>{if(!finished&&item.isConnected&&discoverImageActive.has(item))handleError();},24000);}
 };
 const handleError=()=>{
  if(finished)return;
  clearTimeout(watchdog);clearTimeout(timer);discoverImageActive.delete(item);img.style.visibility='hidden';amb.style.visibility='hidden';img.removeAttribute('src');
  if(attempts<2){const delay=attempts++===0?2500:6500;retryAt=Date.now()+delay;indicator.querySelector('small').textContent='다시 불러오는 중';timer=setTimeout(()=>{started=false;if(item.isConnected){if(discover)preloadDiscoverImages();else loadImage();}},delay);}
  else{finished=true;indicator.hidden=true;error.hidden=false;surface.setAttribute('aria-busy','false');}
  scheduleView();
 };
 img.addEventListener('load',()=>{clearTimeout(timer);clearTimeout(watchdog);discoverImageActive.delete(item);finished=true;img.style.visibility='';indicator.hidden=true;error.hidden=true;surface.setAttribute('aria-busy','false');
  // The ambient copy comes after the artwork rather than competing with it.
  amb.style.visibility='';amb.src=art.image;scheduleView();
 });
 img.addEventListener('error',()=>{if(img.hasAttribute('src'))handleError();});
 img.alt=art.title+' — '+art.artist;
 if(discover){
  img.style.visibility='hidden';surface.setAttribute('aria-busy','true');
  discoverImageLoaders.set(item,{pause(){
   if(finished)return;clearTimeout(watchdog);clearTimeout(timer);discoverImageActive.delete(item);img.removeAttribute('src');started=false;
  },start(priority,reconnect){
   if(reconnect&&finished&&!img.naturalWidth){attempts=0;started=false;finished=false;retryAt=0;}
   if(finished)return;
   if(started&&Date.now()<retryAt)return;
   if(started){if(discoverImageActive.has(item)){img.fetchPriority=priority;return;}if(img.hasAttribute('src')&&!img.complete){discoverImageActive.add(item);img.fetchPriority=priority;return;}started=false;}
   if(Date.now()>=retryAt){clearTimeout(timer);loadImage(priority);}
  }});
 }else loadImage();
 const grid=!large&&(['artist','collection'].includes(tab)||(tab==='artists'&&searchMode==='artwork'));surface.setAttribute('aria-label',art.title+(grid?' — 크게 보기':' — 두 번 눌러 좋아요, 두 손가락으로 확대'));if(grid)surface.addEventListener('click',()=>openViewer(art.id));else attachArtworkGestures(surface,img,item.querySelector('.zoom-reset'),()=>like(art,item,true));
 item.querySelector('h2').textContent=art.title;item.querySelector('.caption-title').addEventListener('click',()=>detail(art));const artist=item.querySelector('.artist-name');artist.textContent=art.artist;artist.disabled=!artistKey(art.artist);artist.addEventListener('click',()=>{if(large&&viewer.open)closeViewer(()=>openArtist(art.artist));else openArtist(art.artist);});item.querySelector('.art-date').textContent=art.date?' · '+art.date:'';
 const f=item.querySelector('.follow'),key=followKey(art.artist);f.hidden=!key;f.dataset.artist=key;f.dataset.name=art.artist;f.setAttribute('aria-pressed',String(Boolean(followed[key])));f.setAttribute('aria-label',art.artist+(followed[key]?' 팔로우 취소':' 팔로우'));f.textContent=followed[key]?'팔로잉':'＋ 팔로우';f.addEventListener('click',()=>toggleFollow(art));
 const b=item.querySelector('.like');b.dataset.id=art.id;b.setAttribute('aria-pressed',String(Boolean(liked[art.id])));b.setAttribute('aria-label',liked[art.id]?'좋아요 취소':'좋아요');b.addEventListener('click',()=>like(art,item));const less=item.querySelector('.less-recommend');less.dataset.id=art.id;less.disabled=['loading','error'].includes(accountPhase);less.hidden=tab!=='discover'||large;less.setAttribute('aria-pressed',String(Boolean(negative[art.id])));less.setAttribute('aria-label',negative[art.id]?'\ucd94\ucc9c \uc904\uc774\uae30 \ucde8\uc18c':'\uc774 \uc791\ud488 \ub35c \ucd94\ucc9c\ud558\uae30');less.title=less.getAttribute('aria-label');less.addEventListener('click',()=>askLess(art,item));return item;}
let pendingLess=null;
function rerankTail(item){
 if(tab!=='discover'||!state)return;
 const cards=[...feed.querySelectorAll('.card[data-id]')],selected=cards.indexOf(item);
 if(selected<0)return;
 // Preserve all cards that were actually viewed, including intentional backward navigation.
 const furthest=cards.reduce((n,c,i)=>viewed.has(c.dataset.id)?Math.max(n,i):n,selected);
 const tail=cards.slice(furthest+1),ids=new Set(tail.map(c=>c.dataset.id));
 const returned=state.shown.filter(a=>ids.has(a.id));
 for(const c of tail)c.remove();
 state.shown=state.shown.filter(a=>!ids.has(a.id));
 state.pool=unique([...state.pool,...returned]);
 state.cursor=state.shown.length;state.preferencesDirty=true;state.reserveDone=false;loadMore();
}
function rerankAfterPreferenceSync(){
 if(tab!=='discover'||!state||refreshing||restoringView)return;
 const cards=[...feed.querySelectorAll('.card[data-id]')],visible=visibleCard(cards,main)||cards[0];
 if(visible)rerankTail(visible);
}
function saveLessPreference(pref,yes){
 if(['loading','error'].includes(accountPhase)||accountPhase==='signed-in'&&!account)return false;
 const prior=negative[pref.id],epoch=accountEpoch;
 if(yes)negative=pruneNegatives({...negative,[pref.id]:pref});else delete negative[pref.id];
 if(accountPhase==='signed-in'){
  const onError=()=>{
   // Never write to another account or resurrect a newer choice after a failed write.
   if(accountEpoch===epoch&&accountPhase==='signed-in'&&(yes?negative[pref.id]?.at===pref.at:!negative[pref.id])){
    if(prior)negative={...negative,[pref.id]:prior};else delete negative[pref.id];
    updateLessButtons();rerankAfterPreferenceSync();
   }
   accountError();
  };
  try{account.setLess(pref,yes).catch(onError);}catch{onError();return false;}
 }else{guestLess=negative;writeLocal(NEGATIVE_KEY,guestLess);}
 updateLessButtons();return true;
}
function askLess(art,item){
 if(tab!=='discover'||['loading','error'].includes(accountPhase))return;
 if(negative[art.id]){
  if(saveLessPreference(negative[art.id],false)){
   rerankTail(item);el('announce').textContent='\ucd94\ucc9c \uc904\uc774\uae30\ub97c \ucde8\uc18c\ud588\uc5b4\uc694.';
  }
  return;
 }
 recordVisible();pendingLess={art,item,epoch:accountEpoch};el('less-title').textContent=art.title;
 el('less-description').textContent=accountPhase==='signed-in'
  ?'\ub85c\uadf8\uc778\ud55c \ubaa8\ub4e0 \uae30\uae30\uc5d0\uc11c \ube44\uc2b7\ud55c \uc791\ud488\uc744 \ub35c \ucd94\ucc9c\ud574\uc694. \uc88b\uc544\uc694\uc640 \uad00\uc2ec \uc791\uac00\ub294 \uadf8\ub300\ub85c \uc720\uc9c0\ub3fc\uc694.'
  :'\uc774 \uae30\uae30\uc5d0\uc11c \ube44\uc2b7\ud55c \uc791\ud488\uc744 \ub35c \ucd94\ucc9c\ud574\uc694. \uc88b\uc544\uc694\uc640 \uad00\uc2ec \uc791\uac00\ub294 \uadf8\ub300\ub85c \uc720\uc9c0\ub3fc\uc694.';
 el('less-dialog').showModal();
}
el('less-cancel').addEventListener('click',()=>el('less-dialog').close());
el('less-confirm').addEventListener('click',()=>{
 if(!pendingLess)return;
 const {art,item,epoch}=pendingLess;
 if(epoch!==accountEpoch){el('less-dialog').close();return;}
 if(saveLessPreference({id:art.id,at:Date.now(),title:art.title,artist:art.artist,tags:art.tags},true)){
  el('less-dialog').close();rerankTail(item);
  el('announce').textContent='\ube44\uc2b7\ud55c \uc791\ud488\uc758 \ucd94\ucc9c\uc744 \uc904\uc600\uc5b4\uc694.';
 }
});
el('less-dialog').addEventListener('close',()=>{pendingLess=null;scheduleView();});
const viewer=el('gallery-viewer'),viewerScroll=el('viewer-scroll'),viewerFeed=el('viewer-feed'),viewerCount=el('viewer-count');
let viewerSource=null,viewerAfterClose=null,viewerClosing=false;
new ResizeObserver(()=>viewer.style.setProperty('--viewer-height',viewerScroll.clientHeight+'px')).observe(viewerScroll);
function viewerArts(){return [...feed.querySelectorAll('.card[data-id]')].map(c=>liked[c.dataset.id]||known.get(c.dataset.id)).filter(Boolean);}
function appendViewerCards(){
 if(!viewer.open||tab!==viewerSource)return;
 const ids=new Set([...viewerFeed.children].map(x=>x.dataset.id));
 for(const a of viewerArts())if(!ids.has(a.id)){viewerFeed.append(card(a,{large:true}));ids.add(a.id);}
 updateViewerCount();
}
function updateViewerCount(){
 const cards=[...viewerFeed.children],y=viewerScroll.getBoundingClientRect().top;let index=0,best=Infinity;
 for(let i=0;i<cards.length;i++){const d=Math.abs(cards[i].getBoundingClientRect().top-y);if(d<best){best=d;index=i;}}
 viewerCount.textContent=cards.length?(index+1)+' / '+cards.length:'';
}
function openViewer(id,fromHistory=false){
 if(!(['artist','collection'].includes(tab)||(tab==='artists'&&searchMode==='artwork'))||viewer.open)return;
 const arts=viewerArts(),index=arts.findIndex(x=>x.id===String(id));if(index<0)return;
 viewerSource=tab;viewerAfterClose=null;viewerClosing=false;viewerFeed.replaceChildren(...arts.map(a=>card(a,{large:true})));
 if(!fromHistory)history.pushState({...history.state,yohakuViewer:String(id)},'');
 viewer.showModal();viewer.style.setProperty('--viewer-height',viewerScroll.clientHeight+'px');
 const align=()=>{const selected=viewerFeed.children[index];if(selected){viewerScroll.scrollTop=selected.offsetTop;updateViewerCount();}};
 align();requestAnimationFrame(()=>{align();scheduleView();});
}
function finishViewerClose(){
 recordVisible();lastVisible=null;
 const after=viewerAfterClose;viewerAfterClose=null;viewerClosing=false;viewerSource=null;
 if(viewer.open)viewer.close();viewerFeed.replaceChildren();updateLikes();updateFollows();if(after)after();
}
function closeViewer(after=null){
 if(!viewer.open||viewerClosing)return;viewerAfterClose=after;viewerClosing=true;
 if(history.state?.yohakuViewer)history.back();else finishViewerClose();
}
el('viewer-back').addEventListener('click',()=>closeViewer());
viewer.addEventListener('cancel',e=>{e.preventDefault();closeViewer();});
let viewerTick=false;viewerScroll.addEventListener('scroll',()=>{scheduleView();if(viewerTick)return;viewerTick=true;requestAnimationFrame(()=>{viewerTick=false;updateViewerCount();if(viewer.open&&viewerSource==='artist'&&viewerScroll.scrollHeight-viewerScroll.scrollTop-viewerScroll.clientHeight<2*viewerScroll.clientHeight)loadArtist();});},{passive:true});
viewer.addEventListener('keydown',e=>{if(e.altKey||e.ctrlKey||e.metaKey||el('detail').open)return;if(['ArrowDown','PageDown','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();viewerScroll.scrollBy({top:(e.key==='ArrowDown'||e.key==='PageDown'?1:-1)*viewerScroll.clientHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}});
function renderCollection(){feed.replaceChildren();status.textContent='';more.hidden=true;const arts=recentLikes(liked);if(!arts.length)feed.append(node('div','좋아요 한 작품이 여기에 모여요.','empty'));else for(const a of arts)feed.append(card(a));}
function artistRow(entry){
 const name=entry.name,key=followKey(name),row=node('div',null,'artist-row'),button=node('button',null,'artist-open'),text=node('span',name);
 const artwork=entry.art||[...known.values()].find(a=>artistMatchKey(a.artist)===artistMatchKey(key));
 if(artwork?.image){const img=node('img');img.src=artwork.image;img.alt='';button.append(img);}else button.append(node('span',name.slice(0,1),'artist-placeholder'));
 const meta=node('div');meta.append(text);if(entry.info)meta.append(node('small',entry.info));button.append(meta);button.addEventListener('click',()=>openArtist(name));
 const f=node('button',followed[key]?'팔로잉':'＋ 팔로우','follow');f.dataset.artist=key;f.dataset.name=name;f.setAttribute('aria-pressed',String(Boolean(followed[key])));f.setAttribute('aria-label',name+(followed[key]?' 팔로우 취소':' 팔로우'));f.addEventListener('click',()=>toggleFollow(artwork||{artist:name}));row.append(button,f);return row;
}
function localMatches(q){const needle=artistMatchKey(artistQuery(q));const map=new Map();for(const a of known.values()){const k=artistMatchKey(a.artist);if(k&&k.includes(needle)&&!map.has(k))map.set(k,{name:a.artist,art:a});}return [...map.values()].slice(0,20);}
function drawSearch(results,message=''){const list=el('artist-result-list');if(!list)return;list.replaceChildren();for(const entry of results)list.append(artistRow(entry));if(message)list.append(node('p',message,'search-note'));else if(!results.length)list.append(node('div','검색 결과가 없어요. 영문 작가 이름을 시도해보세요.','empty'));}
async function searchArtists(q){
 const token=++searchGeneration;searchController?.abort();searchController=new AbortController();searchQuery=q.trim().slice(0,160);
 if(tab!=='artists'||searchMode!=='artist')return;if(!searchQuery){searchResults=[];drawSearch(Object.values(followed).reverse(),Object.keys(followed).length?'':'관심 있는 작가를 검색해 보세요.');return;}
 if(isUkiyoeQuery(searchQuery)){searchResults=['Katsushika Hokusai','Utagawa Hiroshige','Kitagawa Utamaro'].map(name=>({name,info:'浮世絵 · Ukiyo-e'}));drawSearch(searchResults);return;} const local=localMatches(searchQuery);searchResults=local;drawSearch(local,'검색 중…');if(searchQuery.length<2)return;
 try{const u=new URL('/api/artists',location.origin);u.searchParams.set('name',artistQuery(searchQuery));const j=HOSTED?await museumArtists(artistQuery(searchQuery),searchController.signal):await Promise.allSettled([fetch(u,{signal:searchController.signal}).then(r=>{if(!r.ok)throw Error('artist search');return r.json();}),extraArtists(artistQuery(searchQuery),searchController.signal)]).then(([cma,extra])=>{if(cma.status==='rejected'&&extra.status==='rejected')throw cma.reason;return {data:[...(cma.status==='fulfilled'?cma.value.data||[]:[]),...(extra.status==='fulfilled'?extra.value:[])]};});if(token!==searchGeneration||tab!=='artists'||searchMode!=='artist')return;const results=new Map(local.map(x=>[artistMatchKey(x.name),x]));for(const c of j.data||[]){const key=artistMatchKey(c.name);if(key&&!results.has(key))results.set(key,{name:c.name,info:[c.nationality,c.birth_year&&c.death_year?c.birth_year+'–'+c.death_year:''].filter(Boolean).join(' · ')});}searchResults=[...results.values()].slice(0,40);drawSearch(searchResults);}
 catch(e){if(e.name!=='AbortError'&&token===searchGeneration&&tab==='artists'&&searchMode==='artist')drawSearch(local,'미술관 연결이 불안정해요. 현재 확보한 작가만 표시합니다.');}
}
const ARTWORK_PAGE=24;
function artSearchValid(s){return tab==='artists'&&searchMode==='artwork'&&artworkState===s&&artworkQuery===s.query;}
function artworkResults(s,reset=false){
 if(!artSearchValid(s))return;
 const grid=el('artwork-result-list'),note=el('artwork-search-note'),next=el('artwork-search-more');
 if(!grid||!note||!next)return;
 if(reset)grid.replaceChildren();
 const seen=new Set([...grid.querySelectorAll('.card[data-id]')].map(c=>c.dataset.id));
 for(const art of s.arts.slice(0,s.visible))if(!seen.has(art.id)){grid.append(card(art));seen.add(art.id);}
 if(s.loading)note.textContent='\uacf5\uac1c \uc791\ud488\uc744 \ucc3e\ub294 \uc911\u2026';
 else if(!s.query)note.textContent='\uc791\ud488 \uc81c\ubaa9, \uc8fc\uc81c, \uc791\uac00 \uc774\ub984\uc73c\ub85c \uac80\uc0c9\ud574 \ubcf4\uc138\uc694.';
 else if(!s.arts.length)note.textContent=s.remote?'\uac80\uc0c9 \uacb0\uacfc\uac00 \uc5c6\uc5b4\uc694. \ub2e4\ub978 \ud0a4\uc6cc\ub4dc\ub97c \uc2dc\ub3c4\ud574 \ubcf4\uc138\uc694.':'\uc218\uc9d1\ub41c \uc791\ud488\uc5d0 \uc5c6\uc5b4\uc694. \uac80\uc0c9 \ubc84\ud2bc\uc744 \ub20c\ub7ec \ubbf8\uc220\uad00\uc5d0\uc11c\ub3c4 \ucc3e\uc544 \ubcf4\uc138\uc694.';
 else note.textContent=s.arts.length+'\uc810'+(hasMovementKeyword(s.query)?' \u00b7 \ud654\ud48d \uad00\ub828 \uc791\uac00\u00b7\uc18c\uc7a5\ucc98 \uc815\ubcf4':'')+(s.remote?'':' \u00b7 \uc218\uc9d1\ub41c \uc791\ud488, \uac80\uc0c9 \ubc84\ud2bc\uc73c\ub85c \ubbf8\uc220\uad00 \uac80\uc0c9');
 if(s.partial||s.indexError)note.textContent+=(note.textContent?' \u00b7 ':'')+'\uc77c\ubd80 \uacb0\uacfc\ub97c \ubd88\ub7ec\uc624\uc9c0 \ubabb\ud588\uc5b4\uc694.';
 next.hidden=s.loading||!(s.arts.length>s.visible||(s.remote&&s.hasMore));
 appendViewerCards();
}
async function remoteArtworkResults(s){
 if(!artSearchValid(s)||s.loading)return;
 if(s.controller.signal.aborted){s.controller=new AbortController();searchController=s.controller;}
 s.remote=true;s.loading=true;artworkResults(s);
 try{
  const page=await searchMuseum(s.query,s.offsets,s.controller.signal);
  if(!artSearchValid(s))return;
  s.arts=remember(unique([...s.arts,...page.arts]));s.offsets=page.offsets;s.hasMore=page.hasMore;s.partial=page.partial;
 }catch(e){if(!artSearchValid(s)||e.name==='AbortError')return;s.partial=true;s.hasMore=true;}
 finally{if(artSearchValid(s)){s.loading=false;artworkResults(s);}}
}
async function searchArtworks(q,submit=false){
 const query=String(q||'').trim().slice(0,120);artworkQuery=query;
 if(tab!=='artists'||searchMode!=='artwork')return;
 let s=artworkState;
 if(s?.query===query&&!s.controller.signal.aborted){
  if(submit&&!s.loading&&!s.remote&&query)await remoteArtworkResults(s);
  return;
 }
 ++searchGeneration;searchController?.abort();searchController=new AbortController();
 s={query,arts:[],visible:ARTWORK_PAGE,offsets:{painting:0,woodblock:0},remote:false,hasMore:false,loading:Boolean(query),partial:false,indexError:false,controller:searchController};
 artworkState=s;artworkResults(s,true);
 if(!query)return;
 try{const catalog=await catalogSearchIndex();if(!artSearchValid(s)||s.controller.signal.aborted)return;s.arts=remember(rankKeyword([...catalog,...known.values(),...Object.values(liked)],query));}
 catch{if(!artSearchValid(s)||s.controller.signal.aborted)return;s.indexError=true;s.arts=remember(rankKeyword([...known.values(),...Object.values(liked)],query));}
 finally{if(artSearchValid(s)&&!s.controller.signal.aborted){s.loading=false;artworkResults(s);}}
 if(submit&&artSearchValid(s))await remoteArtworkResults(s);
}
function artworkMore(){
 const s=artworkState;if(!s||!artSearchValid(s)||s.loading)return;
 if(s.arts.length>s.visible){s.visible+=ARTWORK_PAGE;artworkResults(s);return;}
 if(s.remote&&s.hasMore){s.visible+=ARTWORK_PAGE;remoteArtworkResults(s);}
}
function renderArtists(){
 feed.replaceChildren();status.textContent='';more.hidden=true;document.body.dataset.searchMode=searchMode;
 const modes=node('div',null,'search-modes');modes.setAttribute('role','group');modes.setAttribute('aria-label','\uac80\uc0c9 \uc720\ud615');
 for(const [mode,label] of [['artist','\uc791\uac00'],['artwork','\uc791\ud488']]){
  const b=node('button',label);b.type='button';b.dataset.mode=mode;b.setAttribute('aria-pressed',String(mode===searchMode));
  b.addEventListener('click',()=>{if(mode!==searchMode){clearTimeout(searchTimer);searchController?.abort();searchGeneration++;searchMode=mode;renderArtists();main.scrollTop=0;}});modes.append(b);
 }
 const form=node('form',null,'artist-search'),input=node('input');input.type='search';input.enterKeyHint='search';
 input.placeholder=searchMode==='artist'?'\uc791\uac00 \uc774\ub984 \uac80\uc0c9':'\uc791\ud488 \uc81c\ubaa9 \u00b7 \uc8fc\uc81c \u00b7 \ud654\ud48d';input.setAttribute('aria-label',input.placeholder);input.autocomplete='off';input.maxLength=searchMode==='artist'?160:120;input.value=searchMode==='artist'?searchQuery:artworkQuery;
 const b=node('button','\uac80\uc0c9');b.type='submit';form.append(input,b);
 form.addEventListener('submit',e=>{e.preventDefault();input.blur();clearTimeout(searchTimer);if(searchMode==='artwork'){if(artworkState?.query===input.value.trim()&&artworkState.loading){artworkState.controller.abort();artworkState=null;}searchArtworks(input.value,true);}else searchArtists(input.value);});
 input.addEventListener('input',()=>{clearTimeout(searchTimer);searchController?.abort();searchGeneration++;if(searchMode==='artwork'){artworkQuery=input.value.trim();searchTimer=setTimeout(()=>searchArtworks(input.value),300);}else{searchQuery=input.value;searchTimer=setTimeout(()=>searchArtists(input.value),300);}});
 feed.append(modes,form);
 if(searchMode==='artist'){
  const list=node('div');list.id='artist-result-list';feed.append(list);
  if(searchQuery){drawSearch(searchResults);searchArtists(searchQuery);}else drawSearch(Object.values(followed).reverse(),Object.keys(followed).length?'':'\uad00\uc2ec \uc788\ub294 \uc791\uac00\ub97c \uac80\uc0c9\ud574 \ubcf4\uc138\uc694.');
 }else{
  const note=node('p',null,'search-note');note.id='artwork-search-note';note.setAttribute('role','status');
  const grid=node('div',null,'artwork-result-grid');grid.id='artwork-result-list';grid.setAttribute('aria-label','\uc791\ud488 \uac80\uc0c9 \uacb0\uacfc');
  const next=node('button','\ub354 \ubcf4\uae30','more');next.id='artwork-search-more';next.hidden=true;next.addEventListener('click',artworkMore);feed.append(note,grid,next);
  if(artworkState?.query===artworkQuery&&!artworkState.loading){artworkResults(artworkState,true);}
  else searchArtworks(artworkQuery);
 }
}
function selectTab(next){cancelFeedRetry();clearFeedNotice();tab=next;document.body.dataset.tab=tab;for(const b of document.querySelectorAll('.tab')){const yes=b.dataset.tab===tab||(tab==='artist'&&b.dataset.tab==='artists');b.classList.toggle('active',yes);if(yes)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}}
let artistReturn=null,restoringView=false,refreshing=false,refreshTicket=0,lastRefreshAt=0;
function setTab(next){
 recordVisible();lastVisible=null;
 if(next!=='discover')cancelRefresh();
 if(tab==='artist'){artistReturn=null;if(history.state?.yohakuArtist)history.replaceState({yohakuBase:true},'');}
 artistGeneration++;activeArtist=null;searchController?.abort();clearTimeout(searchTimer);
 if(next==='discover'){const wasDiscover=tab==='discover';selectTab('discover');if(!wasDiscover){feed.replaceChildren();main.scrollTop=0;}refreshDiscover(wasDiscover,!wasDiscover);return;}
 selectTab(next);state?.controller.abort();if(tab==='collection')renderCollection();else renderArtists();main.scrollTop=0;
}
function restoreArtistOrigin(){
 const saved=artistReturn;artistReturn=null;artistGeneration++;activeArtist=null;searchController?.abort();clearTimeout(searchTimer);
 if(!saved){setTab('artists');return;}
 const interrupted=Boolean(saved.state?.loading);restoringView=true;selectTab(saved.tab);
 if(saved.tab==='discover'&&saved.state){generation++;state=saved.state;state.controller=new AbortController();state.loading=false;state.hostedSupply=null;}
 feed.replaceChildren(...saved.nodes);status.textContent=saved.status;more.hidden=saved.moreHidden;
 if(saved.tab==='discover'){clearFeedNotice();feedNotice('loading');more.hidden=true;}
 if(saved.tab==='artists'&&searchMode==='artist'&&!searchQuery)renderArtists();
 if(saved.tab==='artists'&&searchMode==='artwork'&&artworkState?.loading&&artworkState.controller.signal.aborted){
  const interrupted=artworkState;interrupted.loading=false;
  if(!interrupted.arts.length&&!interrupted.remote){artworkState=null;searchArtworks(interrupted.query);}
  else {interrupted.hasMore=interrupted.remote;artworkResults(interrupted);}
 }
 if(saved.tab==='collection')renderCollection();
 updateLikes();updateFollows();
 restoreScroll(main,feed,saved,()=>{restoringView=false;scheduleView();if(tab==='discover'&&(interrupted||closeToTail()))loadMore();});
}
function artistBack(){if(history.state?.yohakuArtist)history.back();else restoreArtistOrigin();}
window.addEventListener('popstate',e=>{if(viewer.open&&!e.state?.yohakuViewer){finishViewerClose();return;}if(e.state?.yohakuViewer&&!viewer.open){openViewer(e.state.yohakuViewer,true);return;}if(e.state?.yohakuArtist&&e.state.name){if(tab!=='artist')openArtist(e.state.name,true);}else if(tab==='artist'&&artistReturn)restoreArtistOrigin();});
async function openArtist(name,fromHistory=false){
 recordVisible();if(!artistKey(name)||refreshing||tab==='artist'&&artistKey(activeArtist?.name)===artistKey(name))return;
 if(tab!=='artist'){
   artistReturn=captureView({tab,main,feed,state,status,more});
   if(tab==='discover'){generation++;state?.controller.abort();}
   if(!fromHistory)history.pushState({yohakuArtist:true,name},'');
 }else if(history.state?.yohakuArtist)history.replaceState({yohakuArtist:true,name},'');
 searchController?.abort();clearTimeout(searchTimer);state?.controller.abort();const token=++artistGeneration;selectTab('artist');activeArtist={name,skip:0,total:Infinity,seen:new Set(),loading:false,done:false,token};feed.replaceChildren();status.textContent='';more.hidden=true;main.scrollTop=0;const bar=node('div',null,'artist-bar'),back=node('button',artistReturn?.tab==='artists'&&searchMode==='artwork'?'‹ 검색 결과':artistBackLabel(artistReturn?.tab),'artist-back'),h=node('h2',name);back.addEventListener('click',artistBack);const f=node('button',followed[followKey(name)]?'팔로잉':'＋ 팔로우','follow');f.dataset.artist=artistKey(name);f.dataset.name=name;f.setAttribute('aria-pressed',String(Boolean(followed[followKey(name)])));f.addEventListener('click',()=>toggleFollow([...known.values()].find(a=>artistMatchKey(a.artist)===artistMatchKey(name))||{artist:name}));bar.append(back,h,f);feed.append(bar);const candidates=[...known.values(),...Object.values(liked),...Object.values(followed).map(x=>x.art)].filter(a=>a?.id&&a?.image&&artistMatchKey(a.artist)===artistMatchKey(name));for(const a of unique(candidates,activeArtist.seen))feed.append(card(a));
 const gallery=activeArtist;const extra=extraArtistPage(name).then(arts=>{if(tab==='artist'&&activeArtist===gallery){for(const a of unique(remember(arts),gallery.seen))feed.append(card(a));appendViewerCards();if(gallery.seen.size)status.textContent='';}}).catch(()=>{});
 await Promise.allSettled([loadArtist(),extra]);}
async function loadArtist(){const s=activeArtist;if(tab!=='artist'||!s||s.loading||s.done)return;s.loading=true;more.hidden=true;status.textContent='작품을 가져오는 중…';try{const j=await requestPage(s.skip,undefined,s.name);if(tab!=='artist'||s.token!==artistGeneration)return;s.total=Number(j.info?.total)||0;s.skip+=PAGE;const arts=remember(j.arts.filter(a=>artistMatchKey(a.artist)===artistMatchKey(s.name)));for(const a of unique(arts,s.seen))feed.append(card(a));s.done=s.skip>=s.total;status.textContent=s.seen.size===0?'이 작가의 공개 작품을 찾을 수 없어요.':'';more.hidden=s.done;appendViewerCards();}catch{if(tab==='artist'&&s.token===artistGeneration){status.textContent='미술관 연결이 불안정해요. 현재 확보한 작품만 표시하고 있어요.';more.hidden=false;}}finally{s.loading=false;}}
async function requestPage(skip,signal,artist,kind){if(HOSTED)return museumPage(skip,PAGE,artist,{kind,signal});const u=new URL('/api/paintings',location.origin);u.searchParams.set('skip',skip);u.searchParams.set('limit',PAGE);if(artist)u.searchParams.set('artist',artist);if(kind)u.searchParams.set('kind',kind);const deadline=AbortSignal.timeout(18000);const r=await fetch(u,{signal:signal?AbortSignal.any([signal,deadline]):deadline});if(!r.ok)throw Error('museum unavailable');const j=await r.json();if(!Array.isArray(j.data))throw Error('invalid response');return {info:j.info,arts:j.data.map(normalize).filter(Boolean)};}
function pageOffsets(){return shuffle([...Array.from({length:Math.ceil(total/PAGE)},(_,i)=>({skip:i*PAGE,kind:'painting'})),...Array.from({length:Math.ceil(printTotal/PAGE)},(_,i)=>({skip:i*PAGE,kind:'woodblock'}))]);}
let feedRetryTimer=0;
function cancelFeedRetry(){clearTimeout(feedRetryTimer);feedRetryTimer=0;}
function closeToTail(){return main.scrollHeight-main.scrollTop-main.clientHeight<(tab==='discover'?8.5:3.5)*main.clientHeight;}
function feedNotice(phase){
 if(tab!=='discover')return;
 if(status.dataset.feedPhase===phase)return;
 status.dataset.feedPhase=phase;
 status.replaceChildren();
 if(!phase)return;
 const wrap=node('div',null,'feed-notice'),mark=node('span',null,'gallery-mark'),title=node('strong',phase==='end'?'여백':'Yohaku','gallery-loading-title');
 mark.setAttribute('aria-hidden','true');
 wrap.append(mark,title,node('p',phase==='end'?'오늘의 새로운 작품을 모두 감상했어요.':phase==='retry'?'연결이 느려요. 잠시 후 다시 이어갈게요.':phase==='offline'?'인터넷에 연결되면 감상을 이어갈게요.':'다음 작품을 준비하고 있어요.','gallery-loading-copy'));
 status.append(wrap);
}
function clearFeedNotice(){delete status.dataset.feedPhase;status.replaceChildren();}
function scheduleFeedRetry(s,ms){
 cancelFeedRetry();
 if(tab!=='discover'||state!==s||document.hidden||!closeToTail()||!navigator.onLine)return;
 feedRetryTimer=setTimeout(()=>{feedRetryTimer=0;if(state===s&&tab==='discover'&&!document.hidden&&closeToTail())loadMore();},Math.max(100,ms));
}
function availablePool(s){const seenViews=currentViews(),excludedIds=excluded();s.pool=s.pool.filter(a=>discoverEligible(a)&&!seenViews.has(a.id)&&!excludedIds.has(a.id));return s.pool.length;}
function appendDiscover(s,count=BATCH){
 if(count<=0)return 0;
 availablePool(s);
 const batch=recommendBatch(s.pool,count,{index:recommendation,liked:Object.values(liked),followed:Object.values(followed).map(x=>x.name),negative:currentNegative(),recent:s.shown,viewed:currentViews(),cursor:s.cursor||0,allowViewed:false});
 if(!batch.length)return 0;
 const removed=new Set(batch.map(a=>a.id));s.pool=s.pool.filter(a=>!removed.has(a.id));s.cursor=(s.cursor||0)+batch.length;
 // If the viewer has already reached the loading page, replace that page in place.
 const oldTop=main.scrollTop,atWaitingPage=status.getBoundingClientRect().top-main.getBoundingClientRect().top<main.clientHeight*.5;
 const snap=main.style.scrollSnapType;if(atWaitingPage)main.style.scrollSnapType='none';
 for(const a of batch){const n=card(a);s.shown.push(a);feed.append(n);}
 if(atWaitingPage){main.scrollTop=oldTop;main.style.scrollSnapType=snap;}
 preloadDiscoverImages();scheduleView();return batch.length;
}
// Hosting has two independent static suppliers. Never hold the card-rendering
// path behind network I/O; ready metadata is available even when an index
// request is slow. Keep a small reserve beyond the rendered scroll runway.
const FEED_RESERVE_TARGET=24;
function loadHostedMore(render=true){
 if(refreshing||restoringView||tab!=='discover'||!state)return;
 const s=state,g=generation,controller=s.controller;
 const valid=()=>g===generation&&tab==='discover'&&state===s&&s.controller===controller&&!controller.signal.aborted;
 if(!valid())return;
 if(!s.hostedSupply||s.hostedSupply.controller!==controller)
  s.hostedSupply={controller,index:{},reserve:{},museum:{}};
 const jobs=s.hostedSupply;
 cancelFeedRetry();more.hidden=true;
 const ready=()=>availablePool(s);
 const now=()=>Date.now();
 const busy=()=>['index','reserve','museum'].some(name=>jobs[name].pending);
 const refresh=()=>{if(valid()){s.loading=busy();loadHostedMore(closeToTail());}};
 function launch(name,work){
  const job=jobs[name];
  if(job.pending||now()<(job.retryAt||0))return;
  job.pending=true;s.loading=true;
  Promise.resolve().then(work).then(ok=>{
   if(!valid())return;
   job.failures=ok?0:(job.failures||0)+1;
   job.retryAt=ok?0:now()+Math.min(60000,3000*2**Math.min(5,job.failures-1));
  }).catch(()=>{
   if(valid()){job.failures=(job.failures||0)+1;job.retryAt=now()+Math.min(60000,3000*2**Math.min(5,job.failures-1));}
  }).finally(()=>{job.pending=false;refresh();});
 }
 // Render the next page synchronously, even while any supplier is in flight.
 const added=render?appendDiscover(s):0;
 if(!navigator.onLine){feedNotice('offline');return;}
 if(s.preferencesDirty){s.indexDone=false;if(!jobs.index.pending)jobs.index.retryAt=0;}
 if(!s.indexDone&&(!s.indexStarted||ready()<FEED_RESERVE_TARGET||s.preferencesDirty)){
  if(!jobs.index.pending&&now()>=(jobs.index.retryAt||0)){
   s.preferencesDirty=false;
   launch('index',async()=>{
    if(!valid())return false;
    const ok=await refreshIndex(g);
    if(valid()&&ok)s.indexStarted=true;
    return ok;
   });
  }
 }
 if(!s.reserveDone&&ready()<FEED_RESERVE_TARGET){
  launch('reserve',async()=>{
   if(!valid())return false;
   const ids=new Set([...s.seen,...currentViews().keys(),...excluded()]);
   const result=await reserveCandidates(ids,controller.signal,FEED_RESERVE_TARGET);
   if(!valid())return false;
   s.reserveDone=result.exhausted;
   const eligible=result.arts.filter(discoverEligible);
   for(const a of result.arts)if(!discoverEligible(a))s.seen.add(a.id);
   s.pool.push(...unique(shuffle(remember(eligible)),s.seen));
   return true;
  });
 }
 // Live museum requests are a last resort. Wait for static suppliers to
 // either exhaust their candidates or fail; a slow museum may never hold
 // already available metadata hostage.
 const staticUnavailable=(name,done)=>done||(!jobs[name].pending&&now()<(jobs[name].retryAt||0));
 if(ready()<FEED_RESERVE_TARGET&&s.offsets.length&&staticUnavailable('index',s.indexDone)&&staticUnavailable('reserve',s.reserveDone)){
  launch('museum',async()=>{
   if(!valid())return false;
   const pages=s.offsets.splice(0,2);
   const results=await Promise.allSettled(pages.map(async page=>{
    try{
     const j=await requestPage(page.skip,controller.signal,undefined,page.kind);
     if(!valid())return;
     if(page.kind==='woodblock')printTotal=Number(j.info?.total)||printTotal;else total=Number(j.info?.total)||total;
     s.pool.push(...unique(shuffle(remember(j.arts).filter(discoverEligible)),s.seen));
     // Publish each successful page without waiting for the other page.
     loadHostedMore(closeToTail());
    }catch(e){s.offsets.push(page);throw e;}
   }));
   return results.some(r=>r.status==='fulfilled');
  });
 }
 const pending=ready()>0||busy()||!s.indexDone||!s.reserveDone||s.offsets.length>0;
 if(!pending){feedNotice('end');return;}
 const retryTimes=['index','reserve','museum'].map(name=>jobs[name].retryAt||0).filter(t=>t>now());
 feedNotice(!added&&!ready()&&!busy()&&retryTimes.length?'retry':'loading');
 if(closeToTail()){
  if(ready())scheduleFeedRetry(s,added?150:100);
  else if(!busy()&&retryTimes.length)scheduleFeedRetry(s,Math.min(...retryTimes)-now());
 }
}
async function loadMore(){
 if(HOSTED){loadHostedMore();return;}
 if(refreshing||restoringView||tab!=='discover'||!state||state.loading)return;
 const s=state,g=generation;
 const valid=()=>g===generation&&tab==='discover'&&state===s&&!s.controller.signal.aborted;
 if(!valid())return;
 cancelFeedRetry();more.hidden=true;
 if(s.retryAt&&Date.now()<s.retryAt&&!availablePool(s)){feedNotice(navigator.onLine?'retry':'offline');scheduleFeedRetry(s,s.retryAt-Date.now());return;}
 const canSearch=()=>s.offsets.length>0||(s.cloud&&(s.cloudTries||0)<12)||(HOSTED&&!s.reserveDone);
 if(!availablePool(s)&&!canSearch()&&s.indexStarted){feedNotice('end');return;}
 feedNotice(navigator.onLine?'loading':'offline');s.loading=true;
 let failed=false,added=0,fallbackTimer=0,reserveTask=null;
 const began=Date.now();
 // A reserve shard contains inexpensive public metadata, not image bytes.
 // Begin fetching it before the pool dries up; its first successful page
 // can supply cards even while the embedding index is still in flight.
 function prepareReserve(){
  if(!HOSTED||s.reserveDone||availablePool(s)>=BATCH*4)return;
  if(s.reserveTask){reserveTask=s.reserveTask;return;}
  const ids=new Set([...s.seen,...currentViews().keys(),...excluded()]);
  s.reserveTask=reserveCandidates(ids,s.controller.signal).then(result=>{
   if(!valid())return false;
   s.reserveDone=result.exhausted;
   const eligible=result.arts.filter(discoverEligible);
   // Mark rejected metadata as inspected too, to avoid fetching an invalid
   // shard indefinitely. Never place those works in Discover.
   for(const a of result.arts)if(!discoverEligible(a))s.seen.add(a.id);
   s.pool.push(...unique(shuffle(remember(eligible)),s.seen));
   return true;
  }).catch(()=>false).finally(()=>{s.reserveTask=null;});
  reserveTask=s.reserveTask;
 }

 try{
  // Render ready candidates before waiting for a slow connection. Keep personalization
  // refresh ahead of a changed preference, but never block an already buffered page.
  if(!s.preferencesDirty&&(s.indexStarted||recommendation||!navigator.onLine))added+=appendDiscover(s);
  if(!navigator.onLine){feedNotice('offline');return;}
  prepareReserve();
  // On a depleted personalized pool, the static reserve may fill the
  // visible gap without waiting for the slower index refresh to finish.
  if(reserveTask&&!s.preferencesDirty)reserveTask.then(ok=>{
   if(ok&&valid()&&(s.indexStarted||recommendation||Date.now()-began>=1600)&&added<BATCH)added+=appendDiscover(s,BATCH-added);
  });
  // Normal connections get the personalized index first. Slow ones get cached art after a short grace period.
  if(!s.indexStarted&&!recommendation&&!s.preferencesDirty)fallbackTimer=setTimeout(()=>{if(valid()&&!s.preferencesDirty)added+=appendDiscover(s,BATCH-added);},1600);
  if(!s.indexStarted||s.preferencesDirty||(availablePool(s)<BATCH*4&&s.cloud&&(s.cloudTries||0)<12)){
   s.preferencesDirty=false;
   const ok=await refreshIndex(g);clearTimeout(fallbackTimer);if(!valid())return;
   if(ok){s.indexStarted=true;s.cloudTries=(s.cloudTries||0)+1;}else failed=true;
  }
  if(s.preferencesDirty){s.preferencesDirty=false;const ok=await refreshIndex(g);if(!valid())return;if(!ok)failed=true;}
  if(added<BATCH)added+=appendDiscover(s,BATCH-added);
  if(added<BATCH&&reserveTask){
   const ok=await reserveTask;if(!valid())return;if(!ok)failed=true;
   if(added<BATCH)added+=appendDiscover(s,BATCH-added);
  }
  if(added<BATCH&&s.offsets.length){
   // Two bounded independent pages, each can publish immediately; one slow
   // museum request no longer holds up the other or blocks all later offsets.
   const pages=s.offsets.splice(0,2);
   await Promise.allSettled(pages.map(async page=>{
    try{
     const j=await requestPage(page.skip,s.controller.signal,undefined,page.kind);
     if(!valid()){s.offsets.push(page);return;}
     if(page.kind==='woodblock')printTotal=Number(j.info?.total)||printTotal;else total=Number(j.info?.total)||total;
     s.pool.push(...unique(shuffle(remember(j.arts).filter(discoverEligible)),s.seen));
     if(added<BATCH)added+=appendDiscover(s,BATCH-added);
    }catch(e){s.offsets.push(page);if(e.name!=='AbortError'&&valid())failed=true;}
   }));
  }
 }catch(e){if(e.name!=='AbortError'&&valid())failed=true;}
 finally{clearTimeout(fallbackTimer);if(g===generation)s.loading=false;}
 if(!valid())return;
 if(added){s.failures=0;s.retryAt=0;}
 else if(failed){s.failures=(s.failures||0)+1;s.retryAt=Date.now()+Math.min(60000,3000*2**Math.min(5,s.failures-1));}
 else{s.failures=0;s.retryAt=0;}
 const pending=availablePool(s)>0||canSearch()||!s.indexStarted;
 if(!pending){feedNotice('end');return;}
 feedNotice(!navigator.onLine?'offline':failed&&!added?'retry':'loading');
 // Retry automatically, including empty successful pages, only when the user is near the end.
 if(closeToTail())scheduleFeedRetry(s,failed&&!added?s.retryAt-Date.now():added?200:2500);
}
async function refreshIndex(expected){
 const s=state;if(!s||expected!==generation)return;
 let next=null,ok=false;
 try{
  const u=new URL('/api/recommendations',location.origin);
  const anchors=recentLikes(liked).slice(0,6).map(a=>a.id),negativeIds=currentNegative().slice(0,4).map(a=>a.id),artists=Object.values(followed).slice(-3).map(a=>a.name);
  for(const id of [...negativeIds,...anchors].slice(0,6))u.searchParams.append('like',id);
  for(const name of artists)u.searchParams.append('artist',name);
  if(HOSTED){
   const knownIds=new Set([...s.seen,...currentViews().keys(),...excluded()]);
   const payload=await hostedCandidates(anchors,artists,s.controller.signal,{negative:negativeIds,excluded:knownIds});
   next=makeIndex(payload);s.cloud=true;ok=!payload.partialFailure;
   if(expected===generation&&tab==='discover'&&state===s)s.indexDone=Boolean(payload.exhausted&&!payload.partialFailure);
  }else{const r=await fetch(u,{cache:'no-store',signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(5000)])});if(r.ok){next=makeIndex(await r.json());s.cloud=Boolean(next);ok=true;}else if(r.status===404){s.cloud=false;ok=true;}}
 }catch{}
 if(!next&&!HOSTED&&!recommendation){try{const r=await fetch('./embeddings.json',{cache:'no-store',signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(5000)])});if(r.ok){next=makeIndex(await r.json());ok=true;}}catch{}}
 if(expected!==generation||tab!=='discover'||state!==s)return false;
 if(!next)return ok;
 if(recommendation?.model===next.model&&recommendation.dimension===next.dimension){
  const vectors=new Map([...recommendation.vectors,...next.vectors]);const arts=unique([...next.arts,...recommendation.arts]).slice(0,2400);
  recommendation={...next,arts,vectors:new Map(arts.map(a=>[a.id,vectors.get(a.id)]))};
 }else recommendation=next;
 remember(next.arts);s.pool.push(...unique(shuffle(next.arts.filter(discoverEligible)),s.seen));return ok;
}
function cancelRefresh(){
 if(!refreshing)return;refreshTicket++;refreshing=false;document.body.classList.remove('refreshing');main.style.scrollSnapType='';
}
async function refreshDiscover(animate=true,force=false){
 if(refreshing||tab!=='discover'||(!force&&Date.now()-lastRefreshAt<1500))return;
 lastRefreshAt=Date.now();recordVisible();pwaUpdater?.check();refreshing=true;const ticket=++refreshTicket;const valid=()=>ticket===refreshTicket&&tab==='discover';
 cancelFeedRetry();generation++;state?.controller.abort();if(state)state.loading=false;
 document.body.classList.add('refreshing');el('announce').textContent='새 작품을 불러오는 중';
 main.style.scrollSnapType='none';
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const delay=new Promise(resolve=>setTimeout(resolve,reduced?300:620));
 await animateTop(main,animate&&!reduced?420:0,valid);
 await delay;
 if(!valid())return;
 if(await pwaUpdater?.refresh(valid))return;
 if(!valid())return;
 refreshing=false;document.body.classList.remove('refreshing');main.style.scrollSnapType='';
 reset();
}
function reset(){if(tab!=='discover')return;lastVisible=null;state?.controller.abort();generation++;cancelFeedRetry();const pool=shuffle(unique([...seed,...(recommendation?.arts??[])]).filter(discoverEligible));state={pool,seen:new Set(pool.map(a=>a.id)),shown:[],offsets:pageOffsets(),controller:new AbortController(),loading:false,cloud:HOSTED,failed:false,cursor:0};feed.replaceChildren();clearFeedNotice();feedNotice('loading');main.scrollTop=0;loadMore();}
let pullStart=null,pullDistance=0;const THRESHOLD=76;
function startPull(x,y){pullStart=tab==='discover'&&main.scrollTop<=2?{x,y}:null;pullDistance=0;}
function movePull(x,y){if(!pullStart)return false;const dx=x-pullStart.x,dy=y-pullStart.y;if(dy<-10||Math.abs(dx)>Math.max(20,dy)){pullStart=null;pull.classList.remove('active','ready');return false;}if(dy>12){pullDistance=dy;pull.classList.add('active');pull.classList.toggle('ready',dy>=THRESHOLD);pull.style.transform='translate(-50%, '+Math.min(42,(dy-12)*.35)+'px)';return true;}return false;}
function endPull(){const go=pullDistance>=THRESHOLD&&pullStart&&tab==='discover';pullStart=null;pullDistance=0;pull.classList.remove('active','ready');pull.style.transform='';if(go)refreshDiscover(false);}
main.addEventListener('touchstart',e=>{if(e.defaultPrevented||e.target.closest('.zoomed')){pullStart=null;return;}if(e.touches.length===1)startPull(e.touches[0].clientX,e.touches[0].clientY);else pullStart=null;},{passive:true});main.addEventListener('touchmove',e=>{if(e.defaultPrevented||e.target.closest('.zoomed')){pullStart=null;endPull();return;}if(e.touches.length===1&&movePull(e.touches[0].clientX,e.touches[0].clientY)&&e.cancelable)e.preventDefault();},{passive:false});main.addEventListener('touchend',endPull,{passive:true});main.addEventListener('touchcancel',()=>{pullStart=null;endPull();},{passive:true});
main.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0&&!e.target.closest('.zoomed'))startPull(e.clientX,e.clientY);});main.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&e.buttons===1&&!e.target.closest('.zoomed'))movePull(e.clientX,e.clientY);});main.addEventListener('pointerup',e=>{if(e.pointerType==='mouse')endPull();});main.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'){pullStart=null;endPull();}});
let ticking=false;main.addEventListener('scroll',()=>{scheduleView();if(ticking||restoringView||refreshing)return;ticking=true;requestAnimationFrame(()=>{ticking=false;if(closeToTail()){if(tab==='discover')loadMore();else if(tab==='artist')loadArtist();}});},{passive:true});
document.addEventListener('keydown',e=>{if(tab!=='discover'||document.querySelector('dialog[open]')||e.altKey||e.ctrlKey||e.metaKey)return;if(e.key==='r'||e.key==='R'){refreshDiscover(true);e.preventDefault();}else if(['ArrowDown','PageDown','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();main.scrollBy({top:(e.key==='ArrowDown'||e.key==='PageDown'?1:-1)*main.clientHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}});
el('detail').addEventListener('close',scheduleView);el('account-dialog').addEventListener('close',scheduleView);el('close-detail').addEventListener('click',()=>el('detail').close());el('detail').addEventListener('click',e=>{if(e.target===el('detail'))el('detail').close();});el('home').addEventListener('click',()=>setTab('discover'));more.addEventListener('click',()=>tab==='artist'?loadArtist():loadMore());document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
clearFeedNotice();feedNotice('loading');
async function loadSeed(file){
 try{const r=await fetch(file,{signal:AbortSignal.timeout(7000)});if(!r.ok)return;const j=await r.json();const arts=remember(unique(j.data.map(normalize).filter(Boolean)));seed=unique([...seed,...arts]);if(file.includes('print-'))printTotal=Number(j.info?.total)||printTotal;else total=Number(j.info?.total)||total;
 if(state&&tab==='discover'){state.pool.push(...unique(shuffle(arts.filter(discoverEligible)),state.seen));if((HOSTED||!state.loading)&&closeToTail())loadMore();}
 }catch{}
}
const seedsReady=Promise.allSettled([loadSeed('./seed.json'),loadSeed('./print-seed.json')]);
window.addEventListener('online',()=>{if(tab==='discover'&&state){state.retryAt=0;state.failures=0;if(state.hostedSupply)for(const name of ['index','reserve','museum'])state.hostedSupply[name].retryAt=0;preloadDiscoverImages(true);loadMore();}});
window.addEventListener('offline',()=>{cancelFeedRetry();if(tab==='discover')feedNotice('offline');});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){pwaUpdater?.check();if(tab==='discover'&&state){preloadDiscoverImages();if(closeToTail())loadMore();}}});
el('account-button').addEventListener('click',()=>{renderAccount();el('account-dialog').showModal();});el('account-close').addEventListener('click',()=>el('account-dialog').close());el('account-action').addEventListener('click',async()=>{if(!account)return;try{if(['signed-in','error'].includes(accountPhase))await account.signOut();else await account.signIn();el('account-dialog').close();}catch(e){accountError();}});
accountSession({onState:accountState,onData:applyAccountData,guestData:()=>({likes:guestLikes,follows:guestFollows,less:guestLess}),onError:accountError}).then(a=>{account=a;renderAccount();}).catch(()=>accountState({phase:'unconfigured',displayName:''}));
await Promise.race([Promise.allSettled([initialAccountSettled,seedsReady]),new Promise(resolve=>setTimeout(resolve,2500))]);
if(!(await pwaUpdater?.activateReady(()=>tab==='discover'&&!state&&!document.querySelector('dialog[open]')))){reset();queueRecentLikes();}