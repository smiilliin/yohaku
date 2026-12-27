import {shuffle,normalize,unique,artistKey} from './data.mjs';
import {attachArtworkGestures} from './gestures.mjs';
import {makeIndex,recommendBatch,artistQuery,isUkiyoeQuery} from './recommendation.mjs';
import {pruneViews,rememberView,freshCount,visibleArtwork} from './view-history.mjs';
import {HOSTED,museumArtists,museumPage,hostedCandidates} from './hosting-catalog.mjs';
import {accountSession} from './account.mjs?v=15';
import {captureView,restoreScroll,artistBackLabel,animateTop} from './navigation.mjs';
const el=id=>document.getElementById(id),feed=el('feed'),status=el('status'),more=el('more'),main=el('scroll-area'),pull=el('pull');
function loadLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function writeLocal(key,data){try{localStorage.setItem(key,JSON.stringify(data));}catch{}}
let liked=loadLocal('yohaku:likes:v1',loadLocal('yohaku:saved:v1',{})),followed=loadLocal('yohaku:artists:v1',{}),tab='discover',generation=0,state=null,seed=[],previous=new Set(),artistGeneration=0,activeArtist=null;
const VIEW_KEY='yohaku:views:v1';let viewed=pruneViews(loadLocal(VIEW_KEY,{})),lastVisible=null,viewFrame=0;
function currentViews(){viewed=pruneViews(Object.fromEntries(viewed));return viewed;}
function recordVisible(){
 if(tab!=='discover'||refreshing||restoringView||document.hidden||document.querySelector('dialog[open]'))return;
 const r=main.getBoundingClientRect(),card=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('.card');
 const id=visibleArtwork(card,main);if(!id||id===lastVisible)return;
 lastVisible=id;viewed=rememberView(viewed,id);writeLocal(VIEW_KEY,Object.fromEntries(viewed));
}
function scheduleView(){if(!viewFrame)viewFrame=requestAnimationFrame(()=>{viewFrame=0;recordVisible();});}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)scheduleView();});
window.addEventListener('storage',e=>{if(e.key===VIEW_KEY){const other=pruneViews(loadLocal(VIEW_KEY,{}));for(const [id,t] of other)if(t>(viewed.get(id)||0))viewed.set(id,t);currentViews();}});
let account=null,accountPhase='loading',accountName='',guestLikes=liked,guestFollows=followed;
let prioritySent=new Set();
async function requestPriority(id){if(HOSTED)return;id=String(id);if(!/^\d{1,20}$/.test(id)||prioritySent.has(id))return;prioritySent.add(id);try{const r=await fetch('/api/priority?id='+encodeURIComponent(id),{method:'POST'});if(!r.ok)prioritySent.delete(id);}catch{prioritySent.delete(id);}}
async function queueRecentLikes(){for(const art of Object.values(liked).slice(-8))await requestPriority(art.id);}
function accountError(){el('announce').textContent='계정 동기화에 실패했어요. 다시 로그인해 주세요.';el('account-message').textContent='동기화 연결을 확인해 주세요.';}
function accountState({phase,displayName}){accountPhase=phase;accountName=displayName;el('account-button').dataset.signedIn=String(phase==='signed-in');el('account-button').setAttribute('aria-label',phase==='signed-in'?'계정':'Google 로그인');renderAccount();}
function renderAccount(){const b=el('account-action');b.disabled=['loading','unconfigured'].includes(accountPhase)||!account;const signed=['signed-in','error'].includes(accountPhase);b.textContent=signed?'로그아웃':'Google로 로그인';el('account-message').textContent=accountPhase==='unconfigured'?'계정 기능을 연결하는 중이에요. 지금은 기기 내 저장을 이용해요.':accountPhase==='loading'?'계정 정보를 불러오고 있어요.':signed?(accountName||'Google 계정')+(accountPhase==='error'?' · 동기화 실패':' · 좋아요와 관심 작가가 동기화돼요.'):'Google 로그인 시 이 기기의 좋아요와 관심 작가를 계정에 추가해요.';}
function applyAccountData(l,f){if(l===null){liked=guestLikes;followed=guestFollows;}else{liked=l;followed=f;}updateLikes();updateFollows();if(tab==='collection')renderCollection();else if(tab==='artists'&&!searchQuery)renderArtists();if(accountPhase==='signed-in')queueRecentLikes();}
const PAGE=24,BATCH=6;let total=3964,printTotal=601;const known=new Map();let recommendation=null,searchQuery='',searchResults=[],searchGeneration=0,searchController=null,searchTimer=null;
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
new ResizeObserver(()=>document.documentElement.style.setProperty('--feed-height',main.clientHeight+'px')).observe(main);
function remember(arts){for(const a of arts)known.set(a.id,a);return arts;}
function updateLikes(){for(const b of document.querySelectorAll('.like')){const yes=Boolean(liked[b.dataset.id]);b.setAttribute('aria-pressed',String(yes));b.setAttribute('aria-label',yes?'좋아요 취소':'좋아요');}}
function updateFollows(){for(const b of document.querySelectorAll('.follow')){const yes=Boolean(followed[b.dataset.artist]);b.setAttribute('aria-pressed',String(yes));b.setAttribute('aria-label',b.dataset.name+(yes?' 팔로우 취소':' 팔로우'));b.textContent=yes?'팔로잉':'＋ 팔로우';}}
function like(art,item,force=false){if(accountPhase==='loading'||accountPhase==='error')return;const was=Boolean(liked[art.id]);if(was&&!force)delete liked[art.id];else liked[art.id]=art;if(accountPhase==='signed-in'){if(was!==Boolean(liked[art.id]))account.setLike(art,Boolean(liked[art.id])).catch(accountError);}else{guestLikes=liked;writeLocal('yohaku:likes:v1',liked);}if(!was&&liked[art.id])requestPriority(art.id);updateLikes();el('announce').textContent=liked[art.id]?'좋아요 표시됨':'좋아요 취소됨';if(liked[art.id]&&item){const f=item.querySelector('.heart-flash');f.classList.remove('show');void f.offsetWidth;f.classList.add('show');}if(tab==='collection'&&!liked[art.id])renderCollection();}
function toggleFollow(art){if(accountPhase==='loading'||accountPhase==='error')return;const key=artistKey(art.artist);if(!key)return;if(followed[key])delete followed[key];else followed[key]={name:art.artist,art};if(accountPhase==='signed-in')account.setFollow(art.artist,Boolean(followed[key])).catch(accountError);else{guestFollows=followed;writeLocal('yohaku:artists:v1',followed);}updateFollows();el('announce').textContent=followed[key]?art.artist+' 팔로우':'팔로우 취소';if(tab==='artists'&&!searchQuery)renderArtists();}
function detail(art){const d=el('detail-content');d.replaceChildren();const img=node('img');img.src=art.image;img.alt=art.title;d.append(img,node('h2',art.title),node('p',[art.artist,art.date].filter(Boolean).join(' · ')),node('p',art.museum+' · CC0'));const a=node('a','미술관 원본 정보 보기');a.href=art.source;a.target='_blank';a.rel='noopener noreferrer';d.append(a);el('detail').showModal();}
function card(art,{large=false}={}){const item=el('art-template').content.firstElementChild.cloneNode(true),img=item.querySelector('.painting'),amb=item.querySelector('.ambient-image'),surface=item.querySelector('.art-image');item.dataset.id=art.id;img.addEventListener('load',scheduleView,{once:true});img.src=art.image;img.alt=art.title+' — '+art.artist;amb.src=art.image;const grid=!large&&['artist','collection'].includes(tab);surface.setAttribute('aria-label',art.title+(grid?' — 크게 보기':' — 두 번 눌러 좋아요, 두 손가락으로 확대'));img.addEventListener('error',()=>{img.style.visibility='hidden';amb.style.visibility='hidden';item.querySelector('.image-error').hidden=false;},{once:true});if(grid)surface.addEventListener('click',()=>openViewer(art.id));else attachArtworkGestures(surface,img,item.querySelector('.zoom-reset'),()=>like(art,item,true));
 item.querySelector('h2').textContent=art.title;item.querySelector('.caption-title').addEventListener('click',()=>detail(art));const artist=item.querySelector('.artist-name');artist.textContent=art.artist;artist.disabled=!artistKey(art.artist);artist.addEventListener('click',()=>{if(large&&viewer.open)closeViewer(()=>openArtist(art.artist));else openArtist(art.artist);});item.querySelector('.art-date').textContent=art.date?' · '+art.date:'';
 const f=item.querySelector('.follow'),key=artistKey(art.artist);f.hidden=!key;f.dataset.artist=key;f.dataset.name=art.artist;f.setAttribute('aria-pressed',String(Boolean(followed[key])));f.setAttribute('aria-label',art.artist+(followed[key]?' 팔로우 취소':' 팔로우'));f.textContent=followed[key]?'팔로잉':'＋ 팔로우';f.addEventListener('click',()=>toggleFollow(art));
 const b=item.querySelector('.like');b.dataset.id=art.id;b.setAttribute('aria-pressed',String(Boolean(liked[art.id])));b.setAttribute('aria-label',liked[art.id]?'좋아요 취소':'좋아요');b.addEventListener('click',()=>like(art,item));return item;}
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
 if(!['artist','collection'].includes(tab)||viewer.open)return;
 const arts=viewerArts(),index=arts.findIndex(x=>x.id===String(id));if(index<0)return;
 viewerSource=tab;viewerAfterClose=null;viewerClosing=false;viewerFeed.replaceChildren(...arts.map(a=>card(a,{large:true})));
 if(!fromHistory)history.pushState({...history.state,yohakuViewer:String(id)},'');
 viewer.showModal();viewer.style.setProperty('--viewer-height',viewerScroll.clientHeight+'px');
 const align=()=>{const selected=viewerFeed.children[index];if(selected){viewerScroll.scrollTop=selected.offsetTop;updateViewerCount();}};
 align();requestAnimationFrame(align);
}
function finishViewerClose(){
 const after=viewerAfterClose;viewerAfterClose=null;viewerClosing=false;viewerSource=null;
 if(viewer.open)viewer.close();viewerFeed.replaceChildren();updateLikes();updateFollows();if(after)after();
}
function closeViewer(after=null){
 if(!viewer.open||viewerClosing)return;viewerAfterClose=after;viewerClosing=true;
 if(history.state?.yohakuViewer)history.back();else finishViewerClose();
}
el('viewer-back').addEventListener('click',()=>closeViewer());
viewer.addEventListener('cancel',e=>{e.preventDefault();closeViewer();});
let viewerTick=false;viewerScroll.addEventListener('scroll',()=>{if(viewerTick)return;viewerTick=true;requestAnimationFrame(()=>{viewerTick=false;updateViewerCount();if(viewer.open&&viewerSource==='artist'&&viewerScroll.scrollHeight-viewerScroll.scrollTop-viewerScroll.clientHeight<2*viewerScroll.clientHeight)loadArtist();});},{passive:true});
viewer.addEventListener('keydown',e=>{if(e.altKey||e.ctrlKey||e.metaKey||el('detail').open)return;if(['ArrowDown','PageDown','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();viewerScroll.scrollBy({top:(e.key==='ArrowDown'||e.key==='PageDown'?1:-1)*viewerScroll.clientHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}});
function renderCollection(){feed.replaceChildren();status.textContent='';more.hidden=true;const arts=Object.values(liked).reverse();if(!arts.length)feed.append(node('div','좋아요 한 작품이 여기에 모여요.','empty'));else for(const a of arts)feed.append(card(a));}
function artistRow(entry){
 const name=entry.name,key=artistKey(name),row=node('div',null,'artist-row'),button=node('button',null,'artist-open'),text=node('span',name);
 const artwork=entry.art||[...known.values()].find(a=>artistKey(a.artist)===key);
 if(artwork?.image){const img=node('img');img.src=artwork.image;img.alt='';button.append(img);}else button.append(node('span',name.slice(0,1),'artist-placeholder'));
 const meta=node('div');meta.append(text);if(entry.info)meta.append(node('small',entry.info));button.append(meta);button.addEventListener('click',()=>openArtist(name));
 const f=node('button',followed[key]?'팔로잉':'＋ 팔로우','follow');f.dataset.artist=key;f.dataset.name=name;f.setAttribute('aria-pressed',String(Boolean(followed[key])));f.setAttribute('aria-label',name+(followed[key]?' 팔로우 취소':' 팔로우'));f.addEventListener('click',()=>toggleFollow(artwork||{artist:name}));row.append(button,f);return row;
}
function localMatches(q){const needle=artistQuery(q).normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();const map=new Map();for(const a of known.values()){const k=artistKey(a.artist);if(k&&k.normalize('NFD').replace(/\p{Diacritic}/gu,'').includes(needle)&&!map.has(k))map.set(k,{name:a.artist,art:a});}return [...map.values()].slice(0,20);}
function drawSearch(results,message=''){const list=el('artist-result-list');if(!list)return;list.replaceChildren();for(const entry of results)list.append(artistRow(entry));if(message)list.append(node('p',message,'search-note'));else if(!results.length)list.append(node('div','검색 결과가 없어요. 영문 작가 이름을 시도해보세요.','empty'));}
async function searchArtists(q){
 const token=++searchGeneration;searchController?.abort();searchController=new AbortController();searchQuery=q.trim().slice(0,160);
 if(tab!=='artists')return;if(!searchQuery){searchResults=[];drawSearch(Object.values(followed).reverse(),Object.keys(followed).length?'':'관심 있는 작가를 검색해 보세요.');return;}
 if(isUkiyoeQuery(searchQuery)){searchResults=['Katsushika Hokusai','Utagawa Hiroshige','Kitagawa Utamaro'].map(name=>({name,info:'浮世絵 · Ukiyo-e'}));drawSearch(searchResults);return;} const local=localMatches(searchQuery);searchResults=local;drawSearch(local,'검색 중…');if(searchQuery.length<2)return;
 try{const u=new URL('/api/artists',location.origin);u.searchParams.set('name',artistQuery(searchQuery));const j=HOSTED?await museumArtists(artistQuery(searchQuery),searchController.signal):await fetch(u,{signal:searchController.signal}).then(r=>{if(!r.ok)throw Error('artist search');return r.json();});if(token!==searchGeneration||tab!=='artists')return;const results=new Map(local.map(x=>[artistKey(x.name),x]));for(const c of j.data||[]){const key=artistKey(c.name);if(key&&!results.has(key))results.set(key,{name:c.name,info:[c.nationality,c.birth_year&&c.death_year?c.birth_year+'–'+c.death_year:''].filter(Boolean).join(' · ')});}searchResults=[...results.values()].slice(0,40);drawSearch(searchResults);}
 catch(e){if(e.name!=='AbortError'&&token===searchGeneration&&tab==='artists')drawSearch(local,'미술관 연결이 불안정해요. 현재 확보한 작가만 표시합니다.');}
}
function renderArtists(){feed.replaceChildren();status.textContent='';more.hidden=true;const form=node('form',null,'artist-search'),input=node('input');input.type='search';input.placeholder='작가 이름 검색';input.setAttribute('aria-label','작가 이름 검색');input.autocomplete='off';input.maxLength=160;input.value=searchQuery;const b=node('button','검색');b.type='submit';form.append(input,b);form.addEventListener('submit',e=>{e.preventDefault();clearTimeout(searchTimer);searchArtists(input.value);});input.addEventListener('input',()=>{searchQuery=input.value;clearTimeout(searchTimer);searchTimer=setTimeout(()=>searchArtists(input.value),300);});const list=node('div');list.id='artist-result-list';feed.append(form,list);if(searchQuery){drawSearch(searchResults);searchArtists(searchQuery);}else drawSearch(Object.values(followed).reverse(),Object.keys(followed).length?'':'관심 있는 작가를 검색해 보세요.');}
function selectTab(next){tab=next;document.body.dataset.tab=tab;for(const b of document.querySelectorAll('.tab')){const yes=b.dataset.tab===tab||(tab==='artist'&&b.dataset.tab==='artists');b.classList.toggle('active',yes);if(yes)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}}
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
 if(saved.tab==='discover'&&saved.state){generation++;state=saved.state;state.controller=new AbortController();state.loading=false;}
 feed.replaceChildren(...saved.nodes);status.textContent=saved.status;more.hidden=saved.moreHidden;
 if(saved.tab==='artists'&&!searchQuery)renderArtists();
 if(saved.tab==='collection')renderCollection();
 updateLikes();updateFollows();
 restoreScroll(main,feed,saved,()=>{restoringView=false;scheduleView();if(tab==='discover'&&interrupted){status.textContent='';loadMore();}});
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
 searchController?.abort();clearTimeout(searchTimer);state?.controller.abort();const token=++artistGeneration;selectTab('artist');activeArtist={name,skip:0,total:Infinity,seen:new Set(),loading:false,done:false,token};feed.replaceChildren();status.textContent='';more.hidden=true;main.scrollTop=0;const bar=node('div',null,'artist-bar'),back=node('button',artistBackLabel(artistReturn?.tab),'artist-back'),h=node('h2',name);back.addEventListener('click',artistBack);const f=node('button',followed[artistKey(name)]?'팔로잉':'＋ 팔로우','follow');f.dataset.artist=artistKey(name);f.dataset.name=name;f.setAttribute('aria-pressed',String(Boolean(followed[artistKey(name)])));f.addEventListener('click',()=>toggleFollow([...known.values()].find(a=>artistKey(a.artist)===artistKey(name))||{artist:name}));bar.append(back,h,f);feed.append(bar);const candidates=[...known.values(),...Object.values(liked),...Object.values(followed).map(x=>x.art)].filter(a=>a?.id&&a?.image&&artistKey(a.artist)===artistKey(name));for(const a of unique(candidates,activeArtist.seen))feed.append(card(a));await loadArtist();}
async function loadArtist(){const s=activeArtist;if(tab!=='artist'||!s||s.loading||s.done)return;s.loading=true;more.hidden=true;status.textContent='작품을 가져오는 중…';try{const j=await requestPage(s.skip,undefined,s.name);if(tab!=='artist'||s.token!==artistGeneration)return;s.total=Number(j.info?.total)||0;s.skip+=PAGE;const arts=remember(j.arts.filter(a=>artistKey(a.artist)===artistKey(s.name)));for(const a of unique(arts,s.seen))feed.append(card(a));s.done=s.skip>=s.total;status.textContent=s.seen.size===0?'이 작가의 공개 작품을 찾을 수 없어요.':'';more.hidden=s.done;appendViewerCards();}catch{if(tab==='artist'&&s.token===artistGeneration){status.textContent='미술관 연결이 불안정해요. 현재 확보한 작품만 표시하고 있어요.';more.hidden=false;}}finally{s.loading=false;}}
async function requestPage(skip,signal,artist,kind){if(HOSTED)return museumPage(skip,PAGE,artist,{kind,signal});const u=new URL('/api/paintings',location.origin);u.searchParams.set('skip',skip);u.searchParams.set('limit',PAGE);if(artist)u.searchParams.set('artist',artist);if(kind)u.searchParams.set('kind',kind);const r=await fetch(u,{signal});if(!r.ok)throw Error('museum unavailable');const j=await r.json();if(!Array.isArray(j.data))throw Error('invalid response');return {info:j.info,arts:j.data.map(normalize).filter(Boolean)};}
function pageOffsets(){return shuffle([...Array.from({length:Math.ceil(total/PAGE)},(_,i)=>({skip:i*PAGE,kind:'painting'})),...Array.from({length:Math.ceil(printTotal/PAGE)},(_,i)=>({skip:i*PAGE,kind:'woodblock'}))]);}
async function loadMore(){if(refreshing||restoringView||tab!=='discover'||!state||state.loading)return;const s=state,g=generation;s.loading=true;more.hidden=true;status.textContent='';const views=currentViews();try{if(freshCount(s.pool,views)<BATCH&&s.cloud&&(s.cloudTries||0)<8){s.cloudTries=(s.cloudTries||0)+1;await refreshIndex(g,true);}if(freshCount(s.pool,views)<BATCH&&!s.failed&&s.offsets.length){if(!s.pool.length)status.textContent='그림을 가져오는 중…';for(let attempts=0;freshCount(s.pool,views)<BATCH&&s.offsets.length&&attempts<3;attempts++){const page=s.offsets.shift();const j=await requestPage(page.skip,s.controller.signal,undefined,page.kind);if(g!==generation||tab!=='discover')return;if(page.kind==='woodblock')printTotal=Number(j.info?.total)||printTotal;else total=Number(j.info?.total)||total;s.pool.push(...unique(shuffle(remember(j.arts)),s.seen));}}}catch(e){if(e.name!=='AbortError')s.failed=true;}finally{if(g!==generation)return;s.loading=false;}if(tab!=='discover')return;const batch=recommendBatch(s.pool,BATCH,{index:recommendation,liked:Object.values(liked),followed:Object.values(followed).map(x=>x.name),recent:s.shown,viewed:currentViews(),cursor:s.cursor||0});s.cursor=(s.cursor||0)+batch.length;const removed=new Set(batch.map(a=>a.id));s.pool=s.pool.filter(a=>!removed.has(a.id));for(const a of batch){s.shown.push(a);feed.append(card(a));}scheduleView();status.textContent='';if(!s.pool.length&&(s.failed||!s.offsets.length)){status.textContent=s.failed?'미술관 연결이 불안정해요. 맨 위에서 당겨 새로고침하세요.':'새로운 작품을 보려면 맨 위에서 당겨주세요.';more.hidden=true;}else{more.hidden=false;}}
async function refreshIndex(expected,cloudOnly=false){
 const s=state;if(!s||expected!==generation)return;
 let next=null;
 try{
  const u=new URL('/api/recommendations',location.origin);
  for(const a of Object.values(liked).slice(-6))u.searchParams.append('like',a.id);
  for(const a of Object.values(followed).slice(-3))u.searchParams.append('artist',a.name);
  if(HOSTED){next=makeIndex(await hostedCandidates(Object.values(liked).slice(-6).map(a=>a.id),Object.values(followed).slice(-3).map(a=>a.name),s.controller.signal));s.cloud=Boolean(next);}else{const r=await fetch(u,{cache:'no-store',signal:s.controller.signal});if(r.ok){next=makeIndex(await r.json());s.cloud=Boolean(next);}else if(r.status===404)s.cloud=false;}
 }catch{}
 if(!next&&!cloudOnly&&!HOSTED){try{const r=await fetch('./embeddings.json',{cache:'no-store',signal:s.controller.signal});if(r.ok)next=makeIndex(await r.json());}catch{}}
 if(!next||expected!==generation||tab!=='discover'||state!==s)return;
 if(s.cloud&&recommendation?.model===next.model&&recommendation.dimension===next.dimension){
   const vectors=new Map([...recommendation.vectors,...next.vectors]);const arts=unique([...next.arts,...recommendation.arts]).slice(0,1000);
   recommendation={...next,arts,vectors:new Map(arts.map(a=>[a.id,vectors.get(a.id)]))};
 }else recommendation=next;
 remember(next.arts);s.pool.push(...unique(shuffle(next.arts),s.seen));
}
function cancelRefresh(){
 if(!refreshing)return;refreshTicket++;refreshing=false;document.body.classList.remove('refreshing');main.style.scrollSnapType='';
}
async function refreshDiscover(animate=true,force=false){
 if(refreshing||tab!=='discover'||(!force&&Date.now()-lastRefreshAt<1500))return;
 lastRefreshAt=Date.now();recordVisible();refreshing=true;const ticket=++refreshTicket;const valid=()=>ticket===refreshTicket&&tab==='discover';
 generation++;state?.controller.abort();if(state)state.loading=false;
 document.body.classList.add('refreshing');el('announce').textContent='새 작품을 불러오는 중';
 main.style.scrollSnapType='none';
 const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const delay=new Promise(resolve=>setTimeout(resolve,reduced?300:620));
 await animateTop(main,animate&&!reduced?420:0,valid);
 await delay;
 if(!valid())return;
 refreshing=false;document.body.classList.remove('refreshing');main.style.scrollSnapType='';
 reset();
}
function reset(){if(tab!=='discover')return;lastVisible=null;state?.controller.abort();generation++;const pool=shuffle(unique([...seed,...(recommendation?.arts??[])]));state={pool,seen:new Set(pool.map(a=>a.id)),shown:[],offsets:pageOffsets(),controller:new AbortController(),loading:false,failed:false,cursor:0};feed.replaceChildren();status.textContent='';main.scrollTop=0;loadMore();refreshIndex(generation);el('announce').textContent='새로운 작품을 불러왔어요';}
let pullStart=null,pullDistance=0;const THRESHOLD=76;
function startPull(x,y){pullStart=tab==='discover'&&main.scrollTop<=2?{x,y}:null;pullDistance=0;}
function movePull(x,y){if(!pullStart)return false;const dx=x-pullStart.x,dy=y-pullStart.y;if(dy<-10||Math.abs(dx)>Math.max(20,dy)){pullStart=null;pull.classList.remove('active','ready');return false;}if(dy>12){pullDistance=dy;pull.classList.add('active');pull.classList.toggle('ready',dy>=THRESHOLD);pull.style.transform='translate(-50%, '+Math.min(42,(dy-12)*.35)+'px)';return true;}return false;}
function endPull(){const go=pullDistance>=THRESHOLD&&pullStart&&tab==='discover';pullStart=null;pullDistance=0;pull.classList.remove('active','ready');pull.style.transform='';if(go)refreshDiscover(false);}
main.addEventListener('touchstart',e=>{if(e.defaultPrevented||e.target.closest('.zoomed')){pullStart=null;return;}if(e.touches.length===1)startPull(e.touches[0].clientX,e.touches[0].clientY);else pullStart=null;},{passive:true});main.addEventListener('touchmove',e=>{if(e.defaultPrevented||e.target.closest('.zoomed')){pullStart=null;endPull();return;}if(e.touches.length===1&&movePull(e.touches[0].clientX,e.touches[0].clientY)&&e.cancelable)e.preventDefault();},{passive:false});main.addEventListener('touchend',endPull,{passive:true});main.addEventListener('touchcancel',()=>{pullStart=null;endPull();},{passive:true});
main.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0&&!e.target.closest('.zoomed'))startPull(e.clientX,e.clientY);});main.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&e.buttons===1&&!e.target.closest('.zoomed'))movePull(e.clientX,e.clientY);});main.addEventListener('pointerup',e=>{if(e.pointerType==='mouse')endPull();});main.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'){pullStart=null;endPull();}});
let ticking=false;main.addEventListener('scroll',()=>{scheduleView();if(ticking||restoringView||refreshing)return;ticking=true;requestAnimationFrame(()=>{ticking=false;if(main.scrollHeight-main.scrollTop-main.clientHeight<2.5*main.clientHeight){if(tab==='discover')loadMore();else if(tab==='artist')loadArtist();}});},{passive:true});
document.addEventListener('keydown',e=>{if(tab!=='discover'||el('detail').open||e.altKey||e.ctrlKey||e.metaKey)return;if(e.key==='r'||e.key==='R'){refreshDiscover(true);e.preventDefault();}else if(['ArrowDown','PageDown','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();main.scrollBy({top:(e.key==='ArrowDown'||e.key==='PageDown'?1:-1)*main.clientHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}});
el('detail').addEventListener('close',scheduleView);el('account-dialog').addEventListener('close',scheduleView);el('close-detail').addEventListener('click',()=>el('detail').close());el('detail').addEventListener('click',e=>{if(e.target===el('detail'))el('detail').close();});el('home').addEventListener('click',()=>setTab('discover'));more.addEventListener('click',()=>tab==='artist'?loadArtist():loadMore());document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
try{const r=await fetch('./seed.json');if(r.ok){const j=await r.json();seed=remember(unique(j.data.map(normalize).filter(Boolean)));total=Number(j.info?.total)||total;}}catch{}try{const r=await fetch('./print-seed.json');if(r.ok){const j=await r.json();seed=unique([...seed,...remember(j.data.map(normalize).filter(Boolean))]);printTotal=Number(j.info?.total)||printTotal;}}catch{}await refreshIndex();reset();
el('account-button').addEventListener('click',()=>{renderAccount();el('account-dialog').showModal();});el('account-close').addEventListener('click',()=>el('account-dialog').close());el('account-action').addEventListener('click',async()=>{if(!account)return;try{if(['signed-in','error'].includes(accountPhase))await account.signOut();else await account.signIn();el('account-dialog').close();}catch(e){accountError();}});
accountSession({onState:accountState,onData:applyAccountData,guestData:()=>({likes:guestLikes,follows:guestFollows}),onError:accountError}).then(a=>{account=a;renderAccount();}).catch(()=>accountState({phase:'unconfigured',displayName:''}));
queueRecentLikes();
if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});