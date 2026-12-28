import {shuffle,normalize,unique,artistKey} from './data.mjs';
import {attachArtworkGestures} from './gestures.mjs';
import {makeIndex,recommendBatch,artistQuery,isUkiyoeQuery,artistMatchKey,pruneNegatives} from './recommendation.mjs';
import {pruneViews,rememberView,freshCount,visibleCard} from './view-history.mjs';
import {HOSTED,museumArtists,museumPage,hostedCandidates} from './hosting-catalog.mjs';
import {accountSession} from './account.mjs?v=16';
import {extraArtistPage,extraArtists} from './museum-extra.mjs';
import {captureView,restoreScroll,artistBackLabel,animateTop} from './navigation.mjs';
const el=id=>document.getElementById(id),feed=el('feed'),status=el('status'),more=el('more'),main=el('scroll-area'),pull=el('pull');
function loadLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback;}catch{return fallback;}}
function writeLocal(key,data){try{localStorage.setItem(key,JSON.stringify(data));}catch{}}
let liked=loadLocal('yohaku:likes:v1',loadLocal('yohaku:saved:v1',{})),followed=loadLocal('yohaku:artists:v1',{}),tab='discover',generation=0,state=null,seed=[],previous=new Set(),artistGeneration=0,activeArtist=null;
const VIEW_KEY='yohaku:views:v1',NEGATIVE_KEY='yohaku:less:v1';let viewed=pruneViews(loadLocal(VIEW_KEY,{})),negative=pruneNegatives(loadLocal(NEGATIVE_KEY,{})),lastVisible=null,viewFrame=0;
function currentViews(){viewed=pruneViews(Object.fromEntries(viewed));return viewed;}
function currentNegative(){negative=pruneNegatives(negative);return Object.values(negative);}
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
function scheduleView(){if(!viewFrame)viewFrame=requestAnimationFrame(()=>{viewFrame=0;recordVisible();});}
document.addEventListener('visibilitychange',()=>{if(document.hidden)recordVisible(true);else scheduleView();});
window.addEventListener('pagehide',()=>recordVisible(true));
window.addEventListener('storage',e=>{if(e.key===VIEW_KEY){const other=pruneViews(loadLocal(VIEW_KEY,{}));for(const [id,t] of other)if(t>(viewed.get(id)||0))viewed.set(id,t);currentViews();}else if(e.key===NEGATIVE_KEY){negative=pruneNegatives(loadLocal(NEGATIVE_KEY,{}));updateLessButtons();}});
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
function updateLessButtons(){for(const b of document.querySelectorAll('.less-recommend')){const yes=Boolean(negative[b.dataset.id]);b.setAttribute('aria-pressed',String(yes));b.setAttribute('aria-label',yes?'\ucd94\ucc9c \uc904\uc774\uae30 \ucde8\uc18c':'\uc774 \uc791\ud488 \ub35c \ucd94\ucc9c\ud558\uae30');b.title=b.getAttribute('aria-label');}}
function followKey(name){const key=artistKey(name),match=artistMatchKey(name);return key&&(Object.keys(followed).find(k=>artistMatchKey(k)===match)||key);}
function updateFollows(){for(const b of document.querySelectorAll('.follow')){const yes=Boolean(followed[followKey(b.dataset.name)]);b.setAttribute('aria-pressed',String(yes));b.setAttribute('aria-label',b.dataset.name+(yes?' 팔로우 취소':' 팔로우'));b.textContent=yes?'팔로잉':'＋ 팔로우';}}
function like(art,item,force=false){if(accountPhase==='loading'||accountPhase==='error')return;const was=Boolean(liked[art.id]);if(was&&!force)delete liked[art.id];else liked[art.id]=art;if(accountPhase==='signed-in'){if(was!==Boolean(liked[art.id]))account.setLike(art,Boolean(liked[art.id])).catch(accountError);}else{guestLikes=liked;writeLocal('yohaku:likes:v1',liked);}if(!was&&liked[art.id])requestPriority(art.id);updateLikes();el('announce').textContent=liked[art.id]?'좋아요 표시됨':'좋아요 취소됨';if(liked[art.id]&&item){const f=item.querySelector('.heart-flash');f.classList.remove('show');void f.offsetWidth;f.classList.add('show');}if(tab==='collection'&&!liked[art.id])renderCollection();}
function toggleFollow(art){if(accountPhase==='loading'||accountPhase==='error')return;const key=followKey(art.artist);if(!key)return;const storedName=followed[key]?.name||art.artist;if(followed[key])delete followed[key];else followed[key]={name:art.artist,art};if(accountPhase==='signed-in')account.setFollow(storedName,Boolean(followed[key])).catch(accountError);else{guestFollows=followed;writeLocal('yohaku:artists:v1',followed);}updateFollows();el('announce').textContent=followed[key]?art.artist+' 팔로우':'팔로우 취소';if(tab==='artists'&&!searchQuery)renderArtists();}
function detail(art){const d=el('detail-content');d.replaceChildren();const img=node('img');img.src=art.image;img.alt=art.title;d.append(img,node('h2',art.title),node('p',[art.artist,art.date].filter(Boolean).join(' · ')),node('p',art.museum+' · CC0'));const a=node('a','미술관 원본 정보 보기');a.href=art.source;a.target='_blank';a.rel='noopener noreferrer';d.append(a);el('detail').showModal();}
function card(art,{large=false}={}){const item=el('art-template').content.firstElementChild.cloneNode(true),img=item.querySelector('.painting'),amb=item.querySelector('.ambient-image'),surface=item.querySelector('.art-image');item.dataset.id=art.id;img.addEventListener('load',scheduleView,{once:true});img.src=art.image;img.alt=art.title+' — '+art.artist;amb.src=art.image;const grid=!large&&['artist','collection'].includes(tab);surface.setAttribute('aria-label',art.title+(grid?' — 크게 보기':' — 두 번 눌러 좋아요, 두 손가락으로 확대'));img.addEventListener('error',()=>{img.style.visibility='hidden';amb.style.visibility='hidden';item.querySelector('.image-error').hidden=false;},{once:true});if(grid)surface.addEventListener('click',()=>openViewer(art.id));else attachArtworkGestures(surface,img,item.querySelector('.zoom-reset'),()=>like(art,item,true));
 item.querySelector('h2').textContent=art.title;item.querySelector('.caption-title').addEventListener('click',()=>detail(art));const artist=item.querySelector('.artist-name');artist.textContent=art.artist;artist.disabled=!artistKey(art.artist);artist.addEventListener('click',()=>{if(large&&viewer.open)closeViewer(()=>openArtist(art.artist));else openArtist(art.artist);});item.querySelector('.art-date').textContent=art.date?' · '+art.date:'';
 const f=item.querySelector('.follow'),key=followKey(art.artist);f.hidden=!key;f.dataset.artist=key;f.dataset.name=art.artist;f.setAttribute('aria-pressed',String(Boolean(followed[key])));f.setAttribute('aria-label',art.artist+(followed[key]?' 팔로우 취소':' 팔로우'));f.textContent=followed[key]?'팔로잉':'＋ 팔로우';f.addEventListener('click',()=>toggleFollow(art));
 const b=item.querySelector('.like');b.dataset.id=art.id;b.setAttribute('aria-pressed',String(Boolean(liked[art.id])));b.setAttribute('aria-label',liked[art.id]?'좋아요 취소':'좋아요');b.addEventListener('click',()=>like(art,item));const less=item.querySelector('.less-recommend');less.dataset.id=art.id;less.hidden=tab!=='discover'||large;less.setAttribute('aria-pressed',String(Boolean(negative[art.id])));less.setAttribute('aria-label',negative[art.id]?'\ucd94\ucc9c \uc904\uc774\uae30 \ucde8\uc18c':'\uc774 \uc791\ud488 \ub35c \ucd94\ucc9c\ud558\uae30');less.title=less.getAttribute('aria-label');less.addEventListener('click',()=>askLess(art,item));return item;}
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
 state.cursor=state.shown.length;state.preferencesDirty=true;loadMore();
}
function askLess(art,item){
 if(tab!=='discover')return;
 if(negative[art.id]){
  delete negative[art.id];writeLocal(NEGATIVE_KEY,negative);updateLessButtons();rerankTail(item);
  el('announce').textContent='\ucd94\ucc9c \uc904\uc774\uae30\ub97c \ucde8\uc18c\ud588\uc5b4\uc694.';return;
 }
 recordVisible();pendingLess={art,item};el('less-title').textContent=art.title;el('less-dialog').showModal();
}
el('less-cancel').addEventListener('click',()=>el('less-dialog').close());
el('less-confirm').addEventListener('click',()=>{
 if(!pendingLess)return;
 const {art,item}=pendingLess;
 negative=pruneNegatives({...negative,[art.id]:{id:art.id,at:Date.now(),title:art.title,artist:art.artist,tags:art.tags}});
 writeLocal(NEGATIVE_KEY,negative);el('less-dialog').close();updateLessButtons();rerankTail(item);
 el('announce').textContent='\ube44\uc2b7\ud55c \uc791\ud488\uc758 \ucd94\ucc9c\uc744 \uc904\uc600\uc5b4\uc694.';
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
 if(!['artist','collection'].includes(tab)||viewer.open)return;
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
function renderCollection(){feed.replaceChildren();status.textContent='';more.hidden=true;const arts=Object.values(liked).reverse();if(!arts.length)feed.append(node('div','좋아요 한 작품이 여기에 모여요.','empty'));else for(const a of arts)feed.append(card(a));}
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
 if(tab!=='artists')return;if(!searchQuery){searchResults=[];drawSearch(Object.values(followed).reverse(),Object.keys(followed).length?'':'관심 있는 작가를 검색해 보세요.');return;}
 if(isUkiyoeQuery(searchQuery)){searchResults=['Katsushika Hokusai','Utagawa Hiroshige','Kitagawa Utamaro'].map(name=>({name,info:'浮世絵 · Ukiyo-e'}));drawSearch(searchResults);return;} const local=localMatches(searchQuery);searchResults=local;drawSearch(local,'검색 중…');if(searchQuery.length<2)return;
 try{const u=new URL('/api/artists',location.origin);u.searchParams.set('name',artistQuery(searchQuery));const j=HOSTED?await museumArtists(artistQuery(searchQuery),searchController.signal):await Promise.allSettled([fetch(u,{signal:searchController.signal}).then(r=>{if(!r.ok)throw Error('artist search');return r.json();}),extraArtists(artistQuery(searchQuery),searchController.signal)]).then(([cma,extra])=>{if(cma.status==='rejected'&&extra.status==='rejected')throw cma.reason;return {data:[...(cma.status==='fulfilled'?cma.value.data||[]:[]),...(extra.status==='fulfilled'?extra.value:[])]};});if(token!==searchGeneration||tab!=='artists')return;const results=new Map(local.map(x=>[artistMatchKey(x.name),x]));for(const c of j.data||[]){const key=artistMatchKey(c.name);if(key&&!results.has(key))results.set(key,{name:c.name,info:[c.nationality,c.birth_year&&c.death_year?c.birth_year+'–'+c.death_year:''].filter(Boolean).join(' · ')});}searchResults=[...results.values()].slice(0,40);drawSearch(searchResults);}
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
 searchController?.abort();clearTimeout(searchTimer);state?.controller.abort();const token=++artistGeneration;selectTab('artist');activeArtist={name,skip:0,total:Infinity,seen:new Set(),loading:false,done:false,token};feed.replaceChildren();status.textContent='';more.hidden=true;main.scrollTop=0;const bar=node('div',null,'artist-bar'),back=node('button',artistBackLabel(artistReturn?.tab),'artist-back'),h=node('h2',name);back.addEventListener('click',artistBack);const f=node('button',followed[followKey(name)]?'팔로잉':'＋ 팔로우','follow');f.dataset.artist=artistKey(name);f.dataset.name=name;f.setAttribute('aria-pressed',String(Boolean(followed[followKey(name)])));f.addEventListener('click',()=>toggleFollow([...known.values()].find(a=>artistMatchKey(a.artist)===artistMatchKey(name))||{artist:name}));bar.append(back,h,f);feed.append(bar);const candidates=[...known.values(),...Object.values(liked),...Object.values(followed).map(x=>x.art)].filter(a=>a?.id&&a?.image&&artistMatchKey(a.artist)===artistMatchKey(name));for(const a of unique(candidates,activeArtist.seen))feed.append(card(a));
 const gallery=activeArtist;const extra=extraArtistPage(name).then(arts=>{if(tab==='artist'&&activeArtist===gallery){for(const a of unique(remember(arts),gallery.seen))feed.append(card(a));appendViewerCards();if(gallery.seen.size)status.textContent='';}}).catch(()=>{});
 await Promise.allSettled([loadArtist(),extra]);}
async function loadArtist(){const s=activeArtist;if(tab!=='artist'||!s||s.loading||s.done)return;s.loading=true;more.hidden=true;status.textContent='작품을 가져오는 중…';try{const j=await requestPage(s.skip,undefined,s.name);if(tab!=='artist'||s.token!==artistGeneration)return;s.total=Number(j.info?.total)||0;s.skip+=PAGE;const arts=remember(j.arts.filter(a=>artistMatchKey(a.artist)===artistMatchKey(s.name)));for(const a of unique(arts,s.seen))feed.append(card(a));s.done=s.skip>=s.total;status.textContent=s.seen.size===0?'이 작가의 공개 작품을 찾을 수 없어요.':'';more.hidden=s.done;appendViewerCards();}catch{if(tab==='artist'&&s.token===artistGeneration){status.textContent='미술관 연결이 불안정해요. 현재 확보한 작품만 표시하고 있어요.';more.hidden=false;}}finally{s.loading=false;}}
async function requestPage(skip,signal,artist,kind){if(HOSTED)return museumPage(skip,PAGE,artist,{kind,signal});const u=new URL('/api/paintings',location.origin);u.searchParams.set('skip',skip);u.searchParams.set('limit',PAGE);if(artist)u.searchParams.set('artist',artist);if(kind)u.searchParams.set('kind',kind);const r=await fetch(u,{signal});if(!r.ok)throw Error('museum unavailable');const j=await r.json();if(!Array.isArray(j.data))throw Error('invalid response');return {info:j.info,arts:j.data.map(normalize).filter(Boolean)};}
function pageOffsets(){return shuffle([...Array.from({length:Math.ceil(total/PAGE)},(_,i)=>({skip:i*PAGE,kind:'painting'})),...Array.from({length:Math.ceil(printTotal/PAGE)},(_,i)=>({skip:i*PAGE,kind:'woodblock'}))]);}
async function loadMore(){
 if(refreshing||restoringView||tab!=='discover'||!state||state.loading)return;
 const s=state,g=generation;
 if(s.retryAt&&Date.now()<s.retryAt)return;
 s.loading=true;more.hidden=true;status.textContent='';
 const fresh=()=>freshCount(s.pool,currentViews(),excluded());
 const valid=()=>g===generation&&tab==='discover'&&state===s;
 try{
  if(!s.indexStarted||s.preferencesDirty||(fresh()<BATCH&&s.cloud&&(s.cloudTries||0)<12)){
   s.preferencesDirty=false;s.indexStarted=true;s.cloudTries=(s.cloudTries||0)+1;
   if(!feed.children.length)status.textContent='\uc791\ud488\uc744 \ubd88\ub7ec\uc624\ub294 \uc911\u2026';
   await refreshIndex(g);if(!valid())return;
  }
  if(s.preferencesDirty){s.preferencesDirty=false;await refreshIndex(g);if(!valid())return;}
  if(fresh()<BATCH&&s.offsets.length){
   if(!feed.children.length)status.textContent='\uadf8\ub9bc\uc744 \ubd88\ub7ec\uc624\ub294 \uc911\u2026';
   for(let attempts=0;fresh()<BATCH&&s.offsets.length&&attempts<3;attempts++){
    const page=s.offsets[0];const j=await requestPage(page.skip,s.controller.signal,undefined,page.kind);
    if(!valid())return;
    s.offsets.shift();if(page.kind==='woodblock')printTotal=Number(j.info?.total)||printTotal;else total=Number(j.info?.total)||total;
    s.pool.push(...unique(shuffle(remember(j.arts)),s.seen));
   }
  }
 }catch(e){if(e.name!=='AbortError'&&valid())s.retryAt=Date.now()+3000;}
 finally{if(g===generation)s.loading=false;}
 if(!valid())return;
 const batch=recommendBatch(s.pool,BATCH,{index:recommendation,liked:Object.values(liked),followed:Object.values(followed).map(x=>x.name),negative:currentNegative(),recent:s.shown,viewed:currentViews(),cursor:s.cursor||0,allowViewed:false});
 s.cursor=(s.cursor||0)+batch.length;const removed=new Set(batch.map(a=>a.id)),excludedIds=excluded();s.pool=s.pool.filter(a=>!removed.has(a.id)&&!viewed.has(a.id)&&!excludedIds.has(a.id));
 for(const a of batch){const first=!feed.children.length,n=card(a);if(first)n.querySelector('.painting').loading='eager';s.shown.push(a);feed.append(n);}scheduleView();
 const canSearch=s.offsets.length>0||(s.cloud&&(s.cloudTries||0)<12);
 status.textContent=batch.length||s.pool.length?'':canSearch?'\uc0c8\ub85c\uc6b4 \uc791\ud488\uc744 \ub354 \ucc3e\uc744 \uc218 \uc788\uc5b4\uc694. \uc7a0\uc2dc \ud6c4 \ub354 \ubcf4\uae30\ub97c \ub20c\ub7ec \uc8fc\uc138\uc694.':'\ucd5c\uadfc \ubcf8 \uc791\ud488\uc740 \ub2e4\uc2dc \ucd94\ucc9c\ud558\uc9c0 \uc54a\uc544\uc694. \uc0c8 \uc791\ud488\uc774 \ucd94\uac00\ub418\uba74 \ub3cc\uc544\uc640 \uc8fc\uc138\uc694.';
 more.hidden=!s.pool.length&&!canSearch;
}
async function refreshIndex(expected){
 const s=state;if(!s||expected!==generation)return;
 let next=null;
 try{
  const u=new URL('/api/recommendations',location.origin);
  const anchors=Object.values(liked).slice(-6).map(a=>a.id),negativeIds=currentNegative().slice(0,4).map(a=>a.id),artists=Object.values(followed).slice(-3).map(a=>a.name);
  for(const id of [...negativeIds,...anchors].slice(0,6))u.searchParams.append('like',id);
  for(const name of artists)u.searchParams.append('artist',name);
  if(HOSTED){
   const knownIds=new Set([...s.seen,...currentViews().keys(),...excluded()]);
   const payload=await hostedCandidates(anchors,artists,s.controller.signal,{negative:negativeIds,excluded:knownIds});
   next=makeIndex(payload);s.cloud=true;
  }else{const r=await fetch(u,{cache:'no-store',signal:AbortSignal.any([s.controller.signal,AbortSignal.timeout(5000)])});if(r.ok){next=makeIndex(await r.json());s.cloud=Boolean(next);}else if(r.status===404)s.cloud=false;}
 }catch{}
 if(!next&&!HOSTED&&!recommendation){try{const r=await fetch('./embeddings.json',{cache:'no-store',signal:s.controller.signal});if(r.ok)next=makeIndex(await r.json());}catch{}}
 if(!next||expected!==generation||tab!=='discover'||state!==s)return;
 if(recommendation?.model===next.model&&recommendation.dimension===next.dimension){
  const vectors=new Map([...recommendation.vectors,...next.vectors]);const arts=unique([...next.arts,...recommendation.arts]).slice(0,2400);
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
function reset(){if(tab!=='discover')return;lastVisible=null;state?.controller.abort();generation++;const pool=shuffle(unique([...seed,...(recommendation?.arts??[])]));state={pool,seen:new Set(pool.map(a=>a.id)),shown:[],offsets:pageOffsets(),controller:new AbortController(),loading:false,cloud:HOSTED,failed:false,cursor:0};feed.replaceChildren();status.textContent='';main.scrollTop=0;loadMore();el('announce').textContent='새로운 작품을 불러왔어요';}
let pullStart=null,pullDistance=0;const THRESHOLD=76;
function startPull(x,y){pullStart=tab==='discover'&&main.scrollTop<=2?{x,y}:null;pullDistance=0;}
function movePull(x,y){if(!pullStart)return false;const dx=x-pullStart.x,dy=y-pullStart.y;if(dy<-10||Math.abs(dx)>Math.max(20,dy)){pullStart=null;pull.classList.remove('active','ready');return false;}if(dy>12){pullDistance=dy;pull.classList.add('active');pull.classList.toggle('ready',dy>=THRESHOLD);pull.style.transform='translate(-50%, '+Math.min(42,(dy-12)*.35)+'px)';return true;}return false;}
function endPull(){const go=pullDistance>=THRESHOLD&&pullStart&&tab==='discover';pullStart=null;pullDistance=0;pull.classList.remove('active','ready');pull.style.transform='';if(go)refreshDiscover(false);}
main.addEventListener('touchstart',e=>{if(e.defaultPrevented||e.target.closest('.zoomed')){pullStart=null;return;}if(e.touches.length===1)startPull(e.touches[0].clientX,e.touches[0].clientY);else pullStart=null;},{passive:true});main.addEventListener('touchmove',e=>{if(e.defaultPrevented||e.target.closest('.zoomed')){pullStart=null;endPull();return;}if(e.touches.length===1&&movePull(e.touches[0].clientX,e.touches[0].clientY)&&e.cancelable)e.preventDefault();},{passive:false});main.addEventListener('touchend',endPull,{passive:true});main.addEventListener('touchcancel',()=>{pullStart=null;endPull();},{passive:true});
main.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse'&&e.button===0&&!e.target.closest('.zoomed'))startPull(e.clientX,e.clientY);});main.addEventListener('pointermove',e=>{if(e.pointerType==='mouse'&&e.buttons===1&&!e.target.closest('.zoomed'))movePull(e.clientX,e.clientY);});main.addEventListener('pointerup',e=>{if(e.pointerType==='mouse')endPull();});main.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'){pullStart=null;endPull();}});
let ticking=false;main.addEventListener('scroll',()=>{scheduleView();if(ticking||restoringView||refreshing)return;ticking=true;requestAnimationFrame(()=>{ticking=false;if(main.scrollHeight-main.scrollTop-main.clientHeight<2.5*main.clientHeight){if(tab==='discover')loadMore();else if(tab==='artist')loadArtist();}});},{passive:true});
document.addEventListener('keydown',e=>{if(tab!=='discover'||document.querySelector('dialog[open]')||e.altKey||e.ctrlKey||e.metaKey)return;if(e.key==='r'||e.key==='R'){refreshDiscover(true);e.preventDefault();}else if(['ArrowDown','PageDown','ArrowUp','PageUp'].includes(e.key)){e.preventDefault();main.scrollBy({top:(e.key==='ArrowDown'||e.key==='PageDown'?1:-1)*main.clientHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}});
el('detail').addEventListener('close',scheduleView);el('account-dialog').addEventListener('close',scheduleView);el('close-detail').addEventListener('click',()=>el('detail').close());el('detail').addEventListener('click',e=>{if(e.target===el('detail'))el('detail').close();});el('home').addEventListener('click',()=>setTab('discover'));more.addEventListener('click',()=>tab==='artist'?loadArtist():loadMore());document.querySelectorAll('.tab').forEach(b=>b.addEventListener('click',()=>setTab(b.dataset.tab)));
try{const r=await fetch('./seed.json');if(r.ok){const j=await r.json();seed=remember(unique(j.data.map(normalize).filter(Boolean)));total=Number(j.info?.total)||total;}}catch{}try{const r=await fetch('./print-seed.json');if(r.ok){const j=await r.json();seed=unique([...seed,...remember(j.data.map(normalize).filter(Boolean))]);printTotal=Number(j.info?.total)||printTotal;}}catch{}reset();
el('account-button').addEventListener('click',()=>{renderAccount();el('account-dialog').showModal();});el('account-close').addEventListener('click',()=>el('account-dialog').close());el('account-action').addEventListener('click',async()=>{if(!account)return;try{if(['signed-in','error'].includes(accountPhase))await account.signOut();else await account.signIn();el('account-dialog').close();}catch(e){accountError();}});
accountSession({onState:accountState,onData:applyAccountData,guestData:()=>({likes:guestLikes,follows:guestFollows}),onError:accountError}).then(a=>{account=a;renderAccount();}).catch(()=>accountState({phase:'unconfigured',displayName:''}));
queueRecentLikes();
if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});