(function(){
'use strict';

/* =====================================================================
   0. 설정 · 상태
   ===================================================================== */
var API=window.AgentAPI,CFG=API.config;
var CATS=['개발','문서·요약','데이터','업무 자동화','고객지원','번역'];
var app=document.getElementById('app');

var KEY=CFG.useMock?'mock':'api';
function load(name,def){try{var v=localStorage.getItem('agenthub.'+name+'.'+KEY);return v?JSON.parse(v):def;}catch(e){return def;}}
function save(name,v){try{localStorage.setItem('agenthub.'+name+'.'+KEY,JSON.stringify(v));}catch(e){}}
function today(){return new Date().toISOString().slice(0,10);}

var state={
  q:'',cat:'전체',mcpOnly:false,sort:'popular',tab:'overview',
  tags:[],reqTools:[],selectedFile:null,
  submitted:false,editing:null,
  user:null,afterLogin:'',authTab:'login',dl:{},mine:[]
};
function userKey(){return state.user?String(state.user.id):'guest';}
function loadUserData(){
  var demo=CFG.useMock&&state.user&&state.user.username==='demo';
  state.dl=state.user?load('dl.'+userKey(),demo?{'1':{version:'1.2.1',at:'2026-10-20'},'2':{version:'2.1.0',at:'2026-11-03'},'3':{version:'1.0.0',at:'2026-09-01'}}:{}):{};
  state.mine=load('mine.'+userKey(),demo?['4']:[]);
}
function saveDl(){if(state.user)save('dl.'+userKey(),state.dl);}
function saveMine(){save('mine.'+userKey(),state.mine);}
var agents=[];
var browseList=[];
var listLoaded=false;
var reqToken=0,routeToken=0;

/* =====================================================================
   1. 유틸
   ===================================================================== */
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
function sid(x){return String(x);}
function enc(x){return encodeURIComponent(x);}
function find(id){id=sid(id);return agents.filter(function(a){return sid(a.id)===id;})[0];}
function upsert(a){
  var old=find(a.id);
  if(old){var m=old.mcp;Object.assign(old,a);if(a.mcp===undefined)old.mcp=m;return old;}
  agents.push(a);return a;
}
function num(n){return Number(n||0).toLocaleString('ko-KR');}
function size(kb){return kb?(kb>=1024?(kb/1024).toFixed(1)+' MB':kb+' KB'):'-';}
function isSemver(v){return /^\d+\.\d+\.\d+$/.test(v);}
function isValidAgentId(v){return /^[a-z0-9_]{1,64}$/.test(v);}
function isValidPackageFile(file){
  if(!file||!file.name)return false;
  return /\.(zip|tar\.gz|tgz)$/i.test(file.name);
}

/* JSON Schema 표준 검증 (최상위 type: "object" 고정 + 기본 타입/required 검증) */
var ALLOWED_SCHEMA_TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object'];
function validateJsonSchema(str){
  var parsed;
  try{
    parsed=JSON.parse(str);
  }catch(e){
    return {ok:false,error:'올바른 JSON 문법이 아닙니다.'};
  }
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)){
    return {ok:false,error:'JSON 객체({ ... }) 형식이어야 합니다.'};
  }
  if(parsed.type!=='object'){
    return {ok:false,error:'최상위 "type"은 반드시 "object"여야 합니다.'};
  }
  if(parsed.properties!==undefined){
    if(typeof parsed.properties!=='object'||Array.isArray(parsed.properties)||parsed.properties===null){
      return {ok:false,error:'"properties"는 객체 형식이어야 합니다.'};
    }
    var propKeys=Object.keys(parsed.properties);
    for(var i=0;i<propKeys.length;i++){
      var k=propKeys[i],prop=parsed.properties[k];
      if(!prop||typeof prop!=='object'||!prop.type){
        return {ok:false,error:'속성 "'+k+'"에 "type"을 지정해 주세요.'};
      }
      if(ALLOWED_SCHEMA_TYPES.indexOf(prop.type)<0){
        return {ok:false,error:'"'+k+'"의 type("'+prop.type+'")은 지원하지 않습니다. (string, number, integer, boolean, array, object)'};
      }
      if(prop.type==='array'){
        if(!prop.items||typeof prop.items!=='object'||!prop.items.type||ALLOWED_SCHEMA_TYPES.indexOf(prop.items.type)<0){
          return {ok:false,error:'배열 속성 "'+k+'"는 유효한 "items": {"type": "..."} 정의가 필요합니다.'};
        }
      }
    }
  }
  if(parsed.required!==undefined){
    if(!Array.isArray(parsed.required)||parsed.required.some(function(x){return typeof x!=='string';})){
      return {ok:false,error:'"required"는 문자열 배열(["필드명"])이어야 합니다.'};
    }
  }
  return {ok:true,value:parsed};
}

function cmp(a,b){return API.cmpVer(a,b);}
function latest(a){return a.versions[0];}
function stateOf(a){var d=state.dl[sid(a.id)];if(!d)return null;return cmp(d.version,latest(a).v)<0?'outdated':'current';}
function updateCount(){return agents.filter(function(a){return stateOf(a)==='outdated';}).length;}
function isMine(a){
  var u=state.user;
  if(u&&((a.ownerId&&a.ownerId===String(u.id))||(a.ownerEmail&&u.email&&a.ownerEmail.toLowerCase()===u.email.toLowerCase())))return true;
  return state.mine.indexOf(sid(a.id))>-1;
}
/* 수정·삭제·새 버전 배포는 백엔드 규칙과 같게: 로그인 + (소유자 또는 ADMIN) */
function hasOwnerInfo(a){return !!(a.ownerId||a.ownerEmail);}
function canManage(a){
  if(!state.user)return false;
  if(state.user.isAdmin)return true;
  if(isMine(a))return true;
  return CFG.manageAll&&!hasOwnerInfo(a);   // 서버가 소유자 정보를 안 주는 경우에만 manageAll 설정을 따름 (최종 판단은 서버)
}
var toastTimer;
function toast(msg){var t=document.getElementById('toast');t.textContent=msg;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(function(){t.classList.remove('show');},2800);}
function val(id){var el=document.getElementById(id);return el?el.value.trim():'';}
var SEARCH_ICON='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
function loadingHTML(){return '<div class="empty" style="grid-column:1/-1">불러오는 중…</div>';}
function errorHTML(err){return '<div class="empty" style="grid-column:1/-1">'+esc(err&&err.message?err.message:'알 수 없는 오류가 발생했습니다')+'<br><button class="btn primary" type="button" data-act="retry" style="margin-top:14px">다시 시도</button></div>';}
function notFoundHTML(){return '<div class="empty">찾을 수 없는 에이전트입니다.<br><a class="btn primary" href="#browse" style="margin-top:14px">목록으로</a></div>';}

/* =====================================================================
   2. 데이터 불러오기 (API 호출)
   ===================================================================== */
function loadAgents(keyword){
  var tk=++reqToken,mo=state.mcpOnly;
  var p1=mo?API.listMcp():API.list(keyword);
  var p2=mo?Promise.resolve(null):API.listMcp().catch(function(){return null;});
  return Promise.all([p1,p2]).then(function(r){
    if(tk!==reqToken)return null;
    var ids=null;
    if(r[1]){ids={};r[1].forEach(function(a){ids[sid(a.id)]=true;});}
    var list=r[0],k=keyword.toLowerCase();
    if(mo&&k)list=list.filter(function(a){return (a.name+' '+a.description).toLowerCase().indexOf(k)>-1;});
    list=list.map(function(a){
      if(mo)a.mcp=true;else if(ids)a.mcp=!!ids[sid(a.id)];
      return upsert(a);
    });
    if(!keyword&&!mo)listLoaded=true;
    return list;
  });
}
function ensureAgents(){
  if(listLoaded)return Promise.resolve();
  return API.list('').then(function(l){l.forEach(upsert);listLoaded=true;});
}

/* =====================================================================
   3. 에이전트 카드
   ===================================================================== */
function tileHTML(a){
  return '<span class="tile tall"><b>'+esc((a.name||'?').trim().charAt(0)||'?')+'</b><small>'+esc(a.category)+'</small></span>';
}
function cardHTML(a,preview){
  var inner='<div class="card-head">'+tileHTML(a)+'<div style="min-width:0"><h3>'+esc(a.name||'에이전트 이름')+'</h3><p class="muted" style="font-size:.85rem">'+(a.id?'<span class="mono">'+esc(a.id)+'</span>':esc(a.publisher))+(a.mcp?' <span class="badge ok">MCP</span>':'')+'</p></div></div>'
   +'<p class="sum">'+esc(a.summary||'한 줄 소개가 여기에 표시됩니다.')+'</p>'
   +'<div class="tags">'+(a.tags||[]).slice(0,3).map(function(t){return '<span class="tag">'+esc(t)+'</span>';}).join('')+'</div>'
   +'<div class="card-foot">'+(a.rating>0?'<span>★ '+a.rating.toFixed(1)+'</span>':'')+'<span>↓ '+num(a.downloads)+'</span><span class="mono ver">v'+esc(latest(a).v)+'</span></div>';
  return preview?'<div class="card">'+inner+'</div>':'<a class="card" href="#agent-'+enc(a.id)+'">'+inner+'</a>';
}

/* =====================================================================
   4. [화면 ①] 에이전트 검색·목록
   ===================================================================== */
var searchTimer;
function viewBrowse(){
  app.innerHTML='<section class="hero"><div><h1>에이전트 마켓플레이스</h1><p class="muted" id="hero-sub" style="margin-top:6px">&nbsp;</p></div>'
   +'<div class="search"><label for="q" style="position:absolute;left:-9999px">에이전트 검색</label>'+SEARCH_ICON+'<input id="q" type="search" placeholder="이름, 설명으로 검색" autocomplete="off"></div></section>'
   +'<div class="filters"><div class="chips" id="chips"></div><label class="sortbox">정렬<select id="sort"><option value="popular">인기순</option><option value="rating">평점순</option><option value="recent">최근 업데이트순</option><option value="name">이름순</option></select></label></div>'
   +'<p class="muted" id="count" style="margin-bottom:12px;font-size:.9rem">&nbsp;</p><div class="grid" id="results"></div>';
  var q=document.getElementById('q'),sort=document.getElementById('sort');
  q.value=state.q;sort.value=state.sort;
  q.addEventListener('input',function(){state.q=q.value;clearTimeout(searchTimer);searchTimer=setTimeout(fetchBrowse,300);});
  sort.addEventListener('change',function(){state.sort=sort.value;paintResults();});
  paintChips();
  fetchBrowse();
}
function fetchBrowse(){
  var box=document.getElementById('results');if(!box)return;
  box.innerHTML=loadingHTML();
  loadAgents(state.q.trim()).then(function(list){
    if(list===null||!document.getElementById('results'))return;
    browseList=list;paintChips();paintResults();
  }).catch(function(err){
    var b=document.getElementById('results');if(b)b.innerHTML=errorHTML(err);
  });
}
function categories(){
  var present={},out;
  browseList.forEach(function(a){present[a.category]=1;});
  out=CATS.filter(function(c){return present[c];});
  Object.keys(present).forEach(function(c){if(out.indexOf(c)<0)out.push(c);});
  return out;
}
function paintChips(){
  var cats=categories();
  if(state.cat!=='전체'&&cats.indexOf(state.cat)<0&&browseList.length)state.cat='전체';
  document.getElementById('chips').innerHTML=['전체'].concat(cats).map(function(c){
    return '<button class="chip" type="button" data-act="cat" data-cat="'+esc(c)+'" aria-pressed="'+(state.cat===c)+'">'+esc(c)+'</button>';}).join('')
   +'<button class="chip" type="button" data-act="mcp" aria-pressed="'+state.mcpOnly+'">MCP 지원</button>';
}
function paintResults(){
  var box=document.getElementById('results');if(!box)return;
  var list=browseList.filter(function(a){return state.cat==='전체'||a.category===state.cat;}),s=state.sort;
  list.sort(function(a,b){
    if(s==='rating')return b.rating-a.rating;
    if(s==='recent')return latest(b).date<latest(a).date?-1:1;
    if(s==='name')return a.name.localeCompare(b.name,'ko');
    return b.downloads-a.downloads;});
  var total=browseList.reduce(function(n,a){return n+a.downloads;},0);
  document.getElementById('hero-sub').textContent='에이전트 '+browseList.length+'개'+(total>0?' · 누적 다운로드 '+num(total)+'회':'')+(state.mcpOnly?' · MCP 지원만 보는 중':'');
  document.getElementById('count').textContent=(state.q.trim()?'"'+state.q.trim()+'" ':'')+'검색 결과 '+list.length+'개';
  box.innerHTML=list.length?list.map(function(a){return cardHTML(a);}).join('')
    :'<div class="empty" style="grid-column:1/-1">조건에 맞는 에이전트가 없습니다.<br>검색어를 줄이거나 다른 분류를 선택해 보세요.</div>';
}

/* =====================================================================
   5. [화면 ②] 에이전트 상세 정보
   ===================================================================== */
function showDetail(id){
  var rt=routeToken;
  app.innerHTML=loadingHTML();
  Promise.all([API.get(id),API.listMcp().catch(function(){return null;})]).then(function(r){
    if(rt!==routeToken)return;
    var a=r[0];
    if(r[1])a.mcp=r[1].some(function(x){return sid(x.id)===sid(a.id);});
    viewDetail(upsert(a));
  }).catch(function(err){
    if(rt!==routeToken)return;
    app.innerHTML=err.status===404?notFoundHTML():errorHTML(err);
  });
}
function manageBtns(a){
  return '<a class="btn sm" href="#edit-'+enc(a.id)+'">수정</a><button class="btn sm danger" type="button" data-act="del-ask" data-id="'+esc(sid(a.id))+'">삭제</button>';
}
function viewDetail(a){
  var l=latest(a),st=stateOf(a),d=state.dl[sid(a.id)],idAttr=esc(sid(a.id));
  var installed=d?'<div class="installed"><span class="badge '+(st==='current'?'ok':'warn')+'">받은 버전 v'+esc(d.version)+'</span>'+(st==='outdated'?'<span style="color:var(--warn)">v'+esc(l.v)+' 업데이트 가능</span>':'')+'</div>':'';
  app.innerHTML='<a class="crumb" href="#browse">← 목록으로</a>'
   +'<div class="d-head">'+tileHTML(a)
   +'<div class="d-title"><h1>'+esc(a.name)+'</h1><p class="muted"><span class="mono">'+esc(a.id)+'</span>'+(a.mcp?' · <span class="badge ok">MCP 지원</span>':'')+(a.browserSupport?' · <span class="badge ok">브라우저 지원</span>':'')+(isMine(a)?' · <span class="badge ok">내가 등록함</span>':'')+'</p>'
   +'<p class="muted" style="font-size:.9rem">'+(a.rating>0?'★ '+a.rating.toFixed(1)+' ('+num(a.reviews)+'개 평가) · ':'')+'다운로드 '+num(a.downloads)+'회</p></div>'
   +'<div class="d-cta"><button class="btn primary" type="button" data-act="dl" data-id="'+idAttr+'">패키지 다운로드 (ZIP)</button>'
   +(a.mcp!==false?'<button class="btn" type="button" data-act="dl-json" data-id="'+idAttr+'">agent.json 받기 (MCP 커넥터용)</button>':'')+installed
   +(canManage(a)?'<div class="del-zone" id="del-zone">'+manageBtns(a)+'</div>':'')+'</div></div>'
   +'<div class="d-grid"><div><div class="tabs" role="tablist">'
   +[['overview','개요'],['versions','버전 관리'],['install','받는 방법']].map(function(t){return '<button class="tab" role="tab" type="button" data-act="tab" data-tab="'+t[0]+'" aria-selected="'+(state.tab===t[0])+'">'+t[1]+'</button>';}).join('')
   +'</div><div id="panel" data-id="'+idAttr+'"></div></div>'
   +'<aside class="panel"><h2 style="margin-bottom:14px;font-size:1rem">정보</h2><dl class="facts">'
   +'<dt>Agent ID</dt><dd class="mono">'+esc(a.id)+'</dd>'
   +'<dt>최신 버전</dt><dd class="mono">v'+esc(l.v)+'</dd><dt>최종 업데이트</dt><dd>'+esc(l.date||'-')+'</dd>'+(l.size?'<dt>파일 크기</dt><dd>'+size(l.size)+'</dd>':'')
   +(a.requiredModel?'<dt>필요한 LLM</dt><dd>'+esc(a.requiredModel)+'</dd>':'')
   +'<dt>브라우저 지원</dt><dd>'+(a.browserSupport?'지원':'미지원')+'</dd>'
   +(a.mcp!==undefined?'<dt>MCP 지원</dt><dd>'+(a.mcp?'지원':'미지원')+'</dd>':'')+'</dl>'
   +'<div class="tags" style="margin-top:16px">'+a.tags.map(function(t){return '<span class="tag">'+esc(t)+'</span>';}).join('')+'</div></aside></div>';
  paintPanel(a);
}
function paintPanel(a){
  var p=document.getElementById('panel');
  p.innerHTML=state.tab==='versions'?panelVersions(a):state.tab==='install'?panelInstall(a):panelOverview(a);
  Array.prototype.forEach.call(document.querySelectorAll('.tab'),function(b){b.setAttribute('aria-selected',String(b.getAttribute('data-tab')===state.tab));});
}
function panelOverview(a){
  return '<div class="stack">'
   +'<section class="panel"><h2 style="margin-bottom:10px">소개</h2><p>'+esc(a.description||a.summary||'등록된 설명이 없습니다.')+'</p></section>'
   +(a.prompt?'<section class="panel"><h2 style="margin-bottom:10px">시스템 프롬프트</h2><pre style="white-space:pre-wrap">'+esc(a.prompt)+'</pre></section>':'')
   +(a.tools.length?'<section class="panel"><h2 style="margin-bottom:12px">필요한 Tool</h2><ul class="feat">'+a.tools.map(function(t){return '<li class="mono">'+esc(t)+'</li>';}).join('')+'</ul></section>':'')
   +'<div class="two">'
   +'<section class="panel"><h2 style="margin-bottom:10px">입력 스키마 (JSON Schema)</h2><pre>'+esc(a.inputSchema)+'</pre></section>'
   +'<section class="panel"><h2 style="margin-bottom:10px">출력 스키마 (JSON Schema)</h2><pre>'+esc(a.outputSchema)+'</pre></section>'
   +'</div></div>';
}
function panelInstall(a){
  var url=API.downloadUrl(a.id),c1='curl -O -J "'+url+'"',murl=API.downloadUrl(a.id,'mcp'),c2='curl -o agent.json "'+murl+'"';
  function blk(label,c){return '<div class="stack" style="gap:8px"><div class="row" style="justify-content:space-between"><span class="lbl">'+label+'</span><button class="btn sm" type="button" data-act="copy" data-text="'+esc(c)+'">복사</button></div><pre>'+esc(c)+'</pre></div>';}
  return '<div class="panel stack">'+blk('다운로드 주소 (GET)',url)+blk('터미널에서 받기',c1)+'<p class="hint">원본 에이전트 패키지(ZIP 또는 TAR.GZ)를 받습니다.</p>'
    +(a.mcp!==false?blk('MCP 커넥터용 agent.json 주소 (GET)',murl)+blk('터미널에서 agent.json 받기',c2)+'<p class="hint">커넥터의 에이전트 관리 화면에서 가져오기로 선택하는 파일은 원본 패키지가 아니라 이 agent.json입니다. 로그인 쿠키가 필요하면 터미널 대신 위의 버튼을 쓰세요.</p>':'')+'</div>';
}

/* =====================================================================
   6. [화면 ③] 다운로드 · 버전 관리
   ===================================================================== */
function panelVersions(a){
  var l=latest(a),d=state.dl[sid(a.id)];
  var form=canManage(a)?'<form class="panel stack" id="newver-form" novalidate style="margin-bottom:22px"><h2 style="font-size:1.05rem">새 버전 배포</h2>'
    +'<div class="newver"><div class="field"><label for="nv-v">버전</label><input id="nv-v" class="mono" value="'+bump(l.v)+'" inputmode="numeric"><p class="err" id="nv-v-err"></p></div>'
    +'</div>'
    +'<div class="field"><label for="nv-f">새 패키지 파일 (.zip, .tar.gz)</label><input id="nv-f" type="file" accept=".zip,.tar.gz,.tgz,application/zip,application/gzip"><p class="err" id="nv-f-err"></p></div>'
    +'<div class="row"><button class="btn primary" type="submit">배포하기</button><span class="hint">현재 최신 v'+esc(l.v)+' · 버전은 이전보다 커야 합니다 (예: '+bump(l.v)+')</span></div></form>':'';
  var rows=a.versions.map(function(v,i){
    var inst=d&&d.version===v.v;
    return '<li class="ver-row'+(i===0?' first':'')+'"><div class="rail"></div><div class="ver-body"><div class="ver-top"><span class="mono vtag">v'+esc(v.v)+'</span>'
     +(i===0?'<span class="badge ok">최신</span>':'')+(inst?'<span class="badge">받은 버전</span>':'')
     +'<span class="muted" style="font-size:.85rem">'+esc(v.date||'-')+(v.size?' · '+size(v.size):'')+'</span></div>'
     +(v.notes?'<p>'+esc(v.notes)+'</p>':'<p class="muted">변경 내용이 기록되어 있지 않습니다.</p>')
     +(i===0?'<div class="row"><button class="btn sm" type="button" data-act="dl" data-id="'+esc(sid(a.id))+'">'+(inst?'패키지 다시 받기':'패키지 다운로드')+'</button>'+(a.mcp!==false?'<button class="btn sm" type="button" data-act="dl-json" data-id="'+esc(sid(a.id))+'">agent.json 받기</button>':'')+'</div>':'')+'</div></li>';}).join('');
  return form+'<ol class="vers">'+rows+'</ol>'+(a.versions.length<2?'<p class="hint">이전 버전 기록은 서버가 버전 목록을 내려줄 때 표시됩니다.</p>':'');
}
function bump(v){var p=String(v).split('.').map(function(x){return parseInt(x,10)||0;});while(p.length<3)p.push(0);p[2]+=1;return p.slice(0,3).join('.');}

function download(id,btn,kind){
  var a=find(id);if(!a)return Promise.resolve();
  var orig=btn?btn.textContent:'';
  if(btn){btn.disabled=true;btn.textContent='받는 중…';}
  return API.download(id,kind==='mcp'?'agent-'+id+'.json':'agent-'+id+'.zip',kind).then(function(){
    if(state.user){
      state.dl[sid(id)]={version:latest(a).v,at:today()};saveDl();
      toast(a.name+' v'+latest(a).v+(kind==='mcp'?' agent.json':'')+' 다운로드 완료');
    }else toast(a.name+' 다운로드 완료 · 로그인하면 마이페이지에 기록됩니다');
    updateNav();refreshView();
  }).catch(function(err){
    toast(err.message);if(btn){btn.disabled=false;btn.textContent=orig;}
  });
}

function viewMypage(){
  if(!state.user){state.afterLogin='mypage';location.hash='login';return;}
  if(!listLoaded){
    var rt=routeToken;app.innerHTML=loadingHTML();
    ensureAgents().then(function(){if(rt===routeToken){renderMypage();updateNav();}}).catch(function(err){if(rt===routeToken)app.innerHTML=errorHTML(err);});
    return;
  }
  renderMypage();
}
function renderMypage(){
  var u=state.user;
  var ids=Object.keys(state.dl).filter(function(id){return find(id);}),n=ids.length,cnt=updateCount();
  var rows=ids.map(function(id){
    var a=find(id),d=state.dl[id],l=latest(a),st=stateOf(a);
    var badge=st==='current'?'<span class="badge ok">최신 버전</span>':'<span class="badge warn">업데이트 가능</span>';
    return '<tr><td><a class="nm" href="#agent-'+enc(a.id)+'"><span class="tile" style="width:34px;height:34px;font-size:1rem">'+esc(a.name.charAt(0))+'</span>'+esc(a.name)+'</a></td>'
     +'<td class="mono">v'+esc(d.version)+'</td><td class="mono">v'+esc(l.v)+'</td><td>'+badge+'</td><td class="muted">'+esc(d.at)+'</td>'
     +'<td><div class="row" style="flex-wrap:nowrap">'+(st!=='current'?'<button class="btn sm primary" type="button" data-act="update" data-id="'+esc(id)+'">v'+esc(l.v)+'로 다시 받기</button>':'')
     +'<button class="btn sm danger" type="button" data-act="remove" data-id="'+esc(id)+'">기록 삭제</button></div></td></tr>';}).join('');
  var mine=agents.filter(isMine);
  app.innerHTML='<div class="page-head"><h1>마이페이지</h1></div>'
   +'<div class="panel me-card"><span class="tile" style="width:52px;height:52px;font-size:1.4rem">'+esc((u.name||u.username||'?').charAt(0))+'</span>'
   +'<div style="min-width:0"><h2>'+esc(u.name)+'</h2><p class="muted">'+esc(u.username)+'</p></div><button class="btn sm" type="button" data-act="logout" style="margin-left:auto">로그아웃</button></div>'
   +'<h2 class="sec">내 다운로드</h2>'
   +'<div class="sumbar"><div class="panel"><b>'+n+'</b><span class="muted">받은 에이전트</span></div><div class="panel"><b style="color:'+(cnt?'var(--warn)':'inherit')+'">'+cnt+'</b><span class="muted">업데이트 필요</span></div>'
   +(cnt?'<button class="btn primary" type="button" data-act="updateall" style="margin-left:auto">모두 다시 받기</button>':'')+'</div>'
   +(n?'<div class="tablewrap"><table><thead><tr><th>에이전트</th><th>받은 버전</th><th>최신 버전</th><th>상태</th><th>받은 날</th><th></th></tr></thead><tbody>'+rows+'</tbody></table></div>'
      :'<div class="empty">로그인한 뒤 받은 에이전트가 여기에 기록됩니다.<br><a href="#browse" class="btn primary" style="margin-top:14px">에이전트 둘러보기</a></div>')
   +'<h2 class="sec">내가 등록한 에이전트</h2>'
   +(mine.length?'<div class="grid">'+mine.map(function(a){return cardHTML(a);}).join('')+'</div>'
      :'<div class="empty">아직 등록한 에이전트가 없습니다.<br><a href="#register" class="btn primary" style="margin-top:14px">에이전트 등록하기</a></div>');
}

/* =====================================================================
   7. [화면 ④] 에이전트 등록 · 수정 (백엔드 확정 명세 반영)
   ===================================================================== */
var DEFAULT_IN_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    message: { type: "string" },
    count: { type: "integer" }
  },
  required: ["message"]
}, null, 2);

var DEFAULT_OUT_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    result: { type: "string" },
    success: { type: "boolean" }
  },
  required: ["result"]
}, null, 2);

function field(id,label,control,hint){
  return '<div class="field"><label for="'+id+'">'+label+'</label>'+control+(hint?'<p class="hint">'+hint+'</p>':'')+'<p class="err" id="'+id+'-err"></p></div>';
}
function reqBadge(){return ' <span style="color:var(--danger)">*</span>';}

function showEdit(id){
  if(!state.user){state.afterLogin='edit-'+enc(id);location.hash='login';return;}
  var rt=routeToken;app.innerHTML=loadingHTML();
  API.get(id).then(function(a){
    if(rt!==routeToken)return;
    a=upsert(a);
    if(!canManage(a)){location.hash='agent-'+enc(a.id);return;}
    viewRegister(a);
  }).catch(function(err){if(rt===routeToken)app.innerHTML=err.status===404?notFoundHTML():errorHTML(err);});
}

function viewRegister(edit){
  if(!state.user){state.afterLogin=edit?'edit-'+enc(edit.id):'register';location.hash='login';return;}
  state.tags=edit?edit.tags.slice():[];
  state.reqTools=edit?edit.tools.slice():[];
  state.selectedFile=null;
  state.submitted=false;
  state.editing=edit?edit.id:null;

  var cats=CATS.slice();
  if(edit&&cats.indexOf(edit.category)<0)cats.push(edit.category);

  app.innerHTML='<div class="page-head"><h1>'+(edit?'에이전트 수정':'에이전트 등록')+'</h1><p class="muted">'+(edit?'바꾼 내용은 저장하는 즉시 서버에 반영됩니다.':'필수(*) 항목과 에이전트 패키지 압축파일(.zip, .tar.gz)을 입력해 등록하세요.')+'</p></div>'
  +'<div class="reg-grid"><form class="form panel" id="reg-form" novalidate>'

  /* 1. 에이전트 이름 */
  +field('f-name','에이전트 이름'+reqBadge(),'<input id="f-name" maxlength="60" placeholder="예: 보고서 작성 에이전트" autocomplete="off">')

  /* 2. Agent ID (필수, 등록 후 변경 불가) */
  +field('f-id','Agent ID'+reqBadge(),'<input id="f-id" class="mono" maxlength="64" placeholder="예: report_writer_agent" autocomplete="off"'+(edit?' disabled':'')+'>',
    edit?'등록 후에는 Agent ID를 변경할 수 없습니다.':'영문 소문자, 숫자, 언더바(_)만 허용 (1~64자, 등록 후 변경 불가)')

  /* 3. 분류 / 버전 */
  +'<div class="two">'
    +field('f-cat','분류 <span class="muted" style="font-weight:400">(임시 UI)</span>','<select id="f-cat">'+cats.map(function(c){return '<option>'+esc(c)+'</option>';}).join('')+'</select>')
    +field('f-ver','버전'+reqBadge(),'<input id="f-ver" class="mono" value="1.0.0" inputmode="numeric">','major.minor.patch 형식 (예: 1.0.0)')
  +'</div>'

  /* 4. 한 줄 소개 (Backend: description) */
  +field('f-sum','한 줄 소개'+reqBadge(),'<input id="f-sum" maxlength="200" placeholder="에이전트가 하는 일을 한 줄로 소개해 주세요">')

  /* 5. 상세 설명 (임시 UI) */
  +field('f-desc','상세 설명 <span class="muted" style="font-weight:400">(임시 UI)</span>','<textarea id="f-desc" rows="3" placeholder="상세 설명은 추후 백엔드 연동 여부가 결정됩니다."></textarea>')

  /* 6. 시스템 프롬프트 (필수, Backend: prompt) */
  +field('f-prompt','시스템 프롬프트'+reqBadge(),'<textarea id="f-prompt" rows="4" placeholder="예: 당신은 보고서 작성 전문가입니다. 사용자의 요청에 따라 보고서를 작성하세요."></textarea>')

  /* 7. 입력 스키마 / 출력 스키마 (JSON Schema 표준, 최상위 type: object 고정) */
  +'<div class="two">'
    +field('f-in-schema','입력 스키마 (JSON Schema)'+reqBadge(),'<textarea id="f-in-schema" class="code" rows="8">'+esc(DEFAULT_IN_SCHEMA)+'</textarea>','최상위 type은 "object" 고정 · 지원: string, number, integer, boolean, array, object')
    +field('f-out-schema','출력 스키마 (JSON Schema)'+reqBadge(),'<textarea id="f-out-schema" class="code" rows="8">'+esc(DEFAULT_OUT_SCHEMA)+'</textarea>','필수값은 "required" 배열, 배열 요소는 "items"로 정의')
  +'</div>'

  /* 8. 필요한 LLM / 필요한 Tool (선택) */
  +'<div class="two">'
    +field('f-model','필요한 LLM <span class="muted" style="font-weight:400">(선택)</span>',
      '<input id="f-model" list="llm-presets" placeholder="예: GPT-4o, Llama">'
      +'<datalist id="llm-presets"><option value="GPT-4o"><option value="GPT-4o-mini"><option value="Claude 3.5 Sonnet"><option value="Gemini 2.5 Pro"><option value="Llama 3.1 70B"></datalist>')
    +'<div class="field"><span class="lbl">필요한 Tool <span class="muted" style="font-weight:400">(선택 · Enter로 추가)</span></span>'
      +'<div class="taginput"><span id="reqtool-chips" class="row" style="gap:6px"></span><input id="f-reqtool" class="mono" placeholder="예: web_search" aria-label="필요한 Tool 입력"></div></div>'
  +'</div>'

  /* 9. 브라우저 지원 여부 / MCP 지원 여부 (필수 체크박스) */
  +'<div class="two">'
    +'<div class="field"><span class="lbl">브라우저 지원 여부'+reqBadge()+'</span>'
      +'<label style="display:flex;gap:8px;align-items:center;padding:9px 0"><input id="f-browser" type="checkbox" style="width:auto"> 브라우저 환경 지원 (true/false)</label></div>'
    +'<div class="field"><span class="lbl">MCP 지원 여부'+reqBadge()+'</span>'
      +'<label style="display:flex;gap:8px;align-items:center;padding:9px 0"><input id="f-mcp" type="checkbox" style="width:auto"> MCP 프로토콜 지원 (true/false)</label></div>'
  +'</div>'

  /* 10. 태그 / 라이선스 (임시 UI) */
  +'<div class="two">'
    +'<div class="field"><span class="lbl">태그 <span class="muted" style="font-weight:400">(임시 UI · 최대 5개)</span></span>'
      +'<div class="taginput" id="taginput"><span id="tagchips" class="row" style="gap:6px"></span><input id="f-tag" placeholder="입력 후 Enter" aria-label="태그 입력"></div></div>'
    +field('f-lic','라이선스 <span class="muted" style="font-weight:400">(임시 UI)</span>','<select id="f-lic"><option>MIT</option><option>Apache-2.0</option><option>GPL-3.0</option><option>비공개 사용 허가</option></select>')
  +'</div>'

  /* 11. 에이전트 패키지 업로드 (.zip, .tar.gz) */
  +(edit?'':'<div class="field"><span class="lbl">에이전트 패키지 업로드'+reqBadge()+'</span>'
    +'<label class="drop" id="file-drop"><input id="f-file" type="file" accept=".zip,.tar.gz,.tgz,application/zip,application/gzip"><strong id="file-label">클릭하거나 압축파일을 이곳으로 끌어다 놓으세요</strong><span class="hint">지원 형식: ZIP (.zip) 또는 TAR.GZ (.tar.gz)</span></label>'
    +'<p class="err" id="f-file-err"></p></div>')

  +'<div class="row"><button class="btn primary" type="submit">'+(edit?'수정 저장':'등록하기')+'</button><a class="btn" href="#'+(edit?'agent-'+enc(edit.id):'browse')+'">취소</a></div></form>'
  +'<aside class="sticky"><h2 class="side-title">목록에서 보이는 모습</h2><div id="preview"></div><p class="hint">저장하면 이 카드가 탐색 화면에 나타납니다.</p></aside></div>';

  /* 수정 모드일 때 기존 값 채우기 */
  if(edit){
    document.getElementById('f-name').value=edit.name;
    document.getElementById('f-id').value=edit.id;
    document.getElementById('f-cat').value=edit.category;
    document.getElementById('f-ver').value=latest(edit).v;
    document.getElementById('f-sum').value=edit.description||edit.summary;
    document.getElementById('f-desc').value=edit.detailDescription||'';
    document.getElementById('f-prompt').value=edit.prompt||'';
    document.getElementById('f-in-schema').value=edit.inputSchema||DEFAULT_IN_SCHEMA;
    document.getElementById('f-out-schema').value=edit.outputSchema||DEFAULT_OUT_SCHEMA;
    document.getElementById('f-model').value=edit.requiredModel||'';
    document.getElementById('f-browser').checked=!!edit.browserSupport;
    document.getElementById('f-mcp').checked=!!edit.mcp;
    if(Array.prototype.some.call(document.getElementById('f-lic').options,function(o){return o.value===edit.license;})){
      document.getElementById('f-lic').value=edit.license;
    }
  }

  /* 일반 수정에서는 이름·소개만 바꿀 수 있음 (버전·프롬프트·스키마·실행 설정은 서버가 거부 → 새 버전 배포로 변경) */
  if(edit){
    ['f-ver','f-prompt','f-in-schema','f-out-schema','f-model','f-reqtool','f-browser','f-mcp'].forEach(function(i){var el=document.getElementById(i);if(el)el.disabled=true;});
    var note=document.createElement('p');note.className='banner';note.style.margin='0';
    note.innerHTML='일반 수정에서는 <strong>이름과 한 줄 소개</strong>만 바꿀 수 있습니다. 버전·프롬프트·스키마·실행 설정을 바꾸려면 상세 화면의 <strong>버전 관리 → 새 버전 배포</strong>를 이용하세요.';
    document.getElementById('reg-form').insertBefore(note,document.getElementById('reg-form').firstChild);
  }
  var form=document.getElementById('reg-form');
  paintTags();
  paintReqTools();
  paintPreview();

  form.addEventListener('input',function(){paintPreview();if(state.submitted)showErrors(validate());});
  form.addEventListener('submit',function(e){e.preventDefault();submitRegister();});

  /* 필요한 Tool 칩 입력 이벤트 */
  document.getElementById('f-reqtool').addEventListener('keydown',function(e){
    if(e.key==='Enter'||e.key===','){
      e.preventDefault();
      var v=this.value.replace(/,/g,'').trim();
      if(v&&state.reqTools.indexOf(v)<0){state.reqTools.push(v);paintReqTools();}
      this.value='';
    }else if(e.key==='Backspace'&&!this.value&&state.reqTools.length){
      state.reqTools.pop();paintReqTools();
    }
  });

  /* 태그 칩 입력 이벤트 */
  document.getElementById('f-tag').addEventListener('keydown',function(e){
    if(e.key==='Enter'||e.key===','){
      e.preventDefault();
      var v=this.value.replace(/,/g,'').trim();
      if(v&&state.tags.length<5&&state.tags.indexOf(v)<0){state.tags.push(v);paintTags();paintPreview();}
      this.value='';
    }else if(e.key==='Backspace'&&!this.value&&state.tags.length){
      state.tags.pop();paintTags();paintPreview();
    }
  });

  /* 패키지 파일 업로드 이벤트 */
  var fileInput=document.getElementById('f-file'),dropZone=document.getElementById('file-drop');
  if(fileInput&&dropZone){
    fileInput.addEventListener('change',function(){
      setSelectedFile(this.files&&this.files[0]);
      if(state.submitted)showErrors(validate());
    });
    dropZone.addEventListener('dragover',function(e){e.preventDefault();dropZone.classList.add('over');});
    dropZone.addEventListener('dragleave',function(){dropZone.classList.remove('over');});
    dropZone.addEventListener('drop',function(e){
      e.preventDefault();dropZone.classList.remove('over');
      if(e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0]){
        setSelectedFile(e.dataTransfer.files[0]);
        if(state.submitted)showErrors(validate());
      }
    });
  }
}

function setSelectedFile(file){
  state.selectedFile=file||null;
  var lbl=document.getElementById('file-label');
  if(lbl){
    lbl.textContent=file?(file.name+' ('+Math.max(1,Math.round(file.size/1024))+' KB)'):'클릭하거나 압축파일을 이곳으로 끌어다 놓으세요';
  }
}

function paintReqTools(){
  var el=document.getElementById('reqtool-chips');if(!el)return;
  el.innerHTML=state.reqTools.map(function(t){
    return '<span class="chip mono">'+esc(t)+'<button type="button" data-act="rmreqtool" data-tool="'+esc(t)+'" aria-label="'+esc(t)+' 삭제">×</button></span>';
  }).join('');
}

function paintTags(){
  var el=document.getElementById('tagchips');if(!el)return;
  el.innerHTML=state.tags.map(function(t){
    return '<span class="chip">'+esc(t)+'<button type="button" data-act="rmtag" data-tag="'+esc(t)+'" aria-label="'+esc(t)+' 태그 삭제">×</button></span>';
  }).join('');
}

function readForm(){
  var inText=val('f-in-schema'),outText=val('f-out-schema');
  var inCheck=validateJsonSchema(inText),outCheck=validateJsonSchema(outText);
  return {
    id:val('f-id'),
    name:val('f-name'),
    category:val('f-cat'),
    version:val('f-ver'),
    summary:val('f-sum'),
    description:val('f-desc'),
    prompt:val('f-prompt'),
    inputSchemaText:inText,
    outputSchemaText:outText,
    inputSchemaCheck:inCheck,
    outputSchemaCheck:outCheck,
    inputSchemaObj:inCheck.ok?inCheck.value:null,
    outputSchemaObj:outCheck.ok?outCheck.value:null,
    requiredModel:val('f-model'),
    requiredTools:state.reqTools.slice(),
    browserSupport:document.getElementById('f-browser').checked,
    mcpSupport:document.getElementById('f-mcp').checked,
    tags:state.tags.slice(),
    license:val('f-lic'),
    file:state.selectedFile
  };
}

function paintPreview(){
  var el=document.getElementById('preview');if(!el)return;
  var f=readForm();
  el.innerHTML=cardHTML({
    id:f.id,
    name:f.name,
    publisher:'내 팀',
    category:f.category,
    summary:f.summary,
    tags:f.tags,
    rating:0,
    downloads:0,
    mcp:f.mcpSupport,
    versions:[{v:isSemver(f.version)?f.version:'1.0.0'}]
  },true);
}

function validate(){
  var e={},f=readForm(),cur=state.editing!==null?find(state.editing):null;
  if(f.name.length<2)e['f-name']='에이전트 이름을 2자 이상 입력해 주세요.';

  if(state.editing===null){
    if(!isValidAgentId(f.id))e['f-id']='영문 소문자, 숫자, 언더바(_)만 사용해 1~64자로 입력해 주세요.';
    else if(agents.some(function(a){return sid(a.id)===f.id;}))e['f-id']='이미 사용 중인 Agent ID입니다.';
  }

  if(!f.summary)e['f-sum']='한 줄 소개를 입력해 주세요.';
  if(state.editing===null){
    if(!isSemver(f.version))e['f-ver']='1.0.0 같은 형식으로 입력해 주세요.';
    if(!f.prompt)e['f-prompt']='시스템 프롬프트를 입력해 주세요.';
    if(!f.inputSchemaCheck.ok)e['f-in-schema']=f.inputSchemaCheck.error;
    if(!f.outputSchemaCheck.ok)e['f-out-schema']=f.outputSchemaCheck.error;
  }

  if(state.editing===null){
    if(!f.file)e['f-file']='에이전트 패키지 압축파일(.zip 또는 .tar.gz)을 첨부해 주세요.';
    else if(!isValidPackageFile(f.file))e['f-file']='ZIP(.zip) 또는 TAR.GZ(.tar.gz) 파일만 업로드할 수 있습니다.';
  }

  return e;
}

function showErrors(errs){
  ['f-name','f-id','f-ver','f-sum','f-prompt','f-in-schema','f-out-schema','f-file'].forEach(function(id){
    var el=document.getElementById(id+'-err');if(el)el.textContent=errs[id]||'';
    var input=document.getElementById(id);if(input)input.setAttribute('aria-invalid',errs[id]?'true':'false');
  });
}

function submitRegister(){
  state.submitted=true;var errs=validate();showErrors(errs);
  var first=Object.keys(errs)[0];
  if(first){var t=document.getElementById(first);if(t&&t.focus)t.focus();toast('입력 항목 및 JSON Schema 형식을 확인해 주세요');return;}
  var f=readForm(),edit=state.editing!==null,btn=document.querySelector('#reg-form [type="submit"]');
  btn.disabled=true;btn.textContent='저장 중…';

  (edit?API.update(state.editing,f):API.create(f)).then(function(a){
    if(!a){toast('저장했습니다');location.hash='browse';return;}
    a=upsert(a);
    if(!edit){state.mine.push(sid(a.id));saveMine();}
    a.mcp=f.mcpSupport;
    a.browserSupport=f.browserSupport;
    toast(edit?'수정했습니다':'에이전트를 등록했습니다');
    state.tab='overview';
    location.hash='agent-'+enc(a.id);
  }).catch(function(err){
    btn.disabled=false;btn.textContent=edit?'수정 저장':'등록하기';toast(err.message);
  });
}

/* =====================================================================
   7-2. 로그인 · 회원가입 · 로그아웃
   ===================================================================== */
function setSession(user){state.user=user;loadUserData();updateNav();}
function clearSession(){API.setToken('');state.user=null;loadUserData();updateNav();}
function doLogout(){
  API.logout().then(function(){clearSession();toast('로그아웃했습니다');location.hash='browse';refreshView();});
}
var EMAIL_RE=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function viewLogin(){
  if(state.user){location.hash='mypage';return;}
  var su=state.authTab==='signup',canSend=!!API.authPaths.sendCode;
  app.innerHTML='<div class="auth-box panel"><div class="tabs" role="tablist">'
   +[['login','로그인'],['signup','회원가입']].map(function(t){return '<button class="tab" role="tab" type="button" data-act="authtab" data-authtab="'+t[0]+'" aria-selected="'+(state.authTab===t[0])+'">'+t[1]+'</button>';}).join('')+'</div>'
   +'<form class="form" id="auth-form" novalidate>'
   +field('a-email','이메일','<input id="a-email" type="email" maxlength="100" autocomplete="'+(su?'email':'username')+'" autocapitalize="none" placeholder="name@example.com">')
   +(su?(canSend?'<div><button class="btn sm" type="button" id="send-code" data-act="send-code">인증 메일 보내기</button></div>':'')
      +field('a-code','이메일 인증 코드','<input id="a-code" autocomplete="one-time-code" autocapitalize="none">','인증 메일에 적힌 6자리 코드를 입력해 주세요.')
      +field('a-nick','닉네임','<input id="a-nick" maxlength="20" autocomplete="nickname">'):'')
   +field('a-pw','비밀번호','<input id="a-pw" type="password" autocomplete="'+(su?'new-password':'current-password')+'">',su?'12~72자':'')
   +(su?field('a-pw2','비밀번호 확인','<input id="a-pw2" type="password" autocomplete="new-password">'):'')
   +'<p class="err" id="a-err"></p>'
   +'<button class="btn primary" type="submit">'+(su?'가입하고 로그인':'로그인')+'</button></form>'
   +(state.afterLogin?'<p class="hint" style="margin-top:12px">'+(state.afterLogin==='mypage'?'마이페이지는':'이 기능은')+' 로그인한 뒤에 사용할 수 있습니다.</p>':'')+'</div>';
  document.getElementById('a-email').focus();
}
function submitAuth(){
  var su=state.authTab==='signup',email=val('a-email'),pw=document.getElementById('a-pw').value,err=document.getElementById('a-err'),btn=document.querySelector('#auth-form [type="submit"]'),e={};
  if(!EMAIL_RE.test(email))e['a-email']='올바른 이메일 주소를 입력해 주세요.';
  if(su&&!val('a-code'))e['a-code']='이메일로 받은 인증 코드를 입력해 주세요.';
  if(su&&(!val('a-nick')||val('a-nick').length>20))e['a-nick']='닉네임을 1~20자로 입력해 주세요.';
  if(su&&(pw.length<12||pw.length>72))e['a-pw']='비밀번호는 12자 이상 72자 이하로 입력해 주세요.';
  else if(!su&&!pw)e['a-pw']='비밀번호를 입력해 주세요.';
  if(su&&document.getElementById('a-pw2').value!==pw)e['a-pw2']='비밀번호가 서로 다릅니다.';
  ['a-email','a-code','a-nick','a-pw','a-pw2'].forEach(function(k){var el=document.getElementById(k+'-err');if(el)el.textContent=e[k]||'';});
  err.textContent='';
  var first=Object.keys(e)[0];if(first){document.getElementById(first).focus();return;}
  var label=btn.textContent;btn.disabled=true;btn.textContent='처리 중…';
  /* 회원가입: ① 코드 확인(verify-code) → verificationToken ② signup ③ 로그인 */
  var code=val('a-code'),vt=state.vToken;
  var tokenP=!su?null:(vt&&vt.email===email&&vt.code===code?Promise.resolve(vt.token):API.verifyCode(email,code).then(function(t){state.vToken={email:email,code:code,token:t};return t;}));
  var p=su?tokenP.then(function(t){return API.signup(email,pw,val('a-nick'),t);}).then(function(){state.vToken=null;return API.login(email,pw);}):API.login(email,pw);
  p.then(function(user){
    setSession(user);toast(user.name+'님, 환영합니다');state.authTab='login';
    var go=state.afterLogin||'browse';state.afterLogin='';location.hash=go;
    if(location.hash.slice(1)===go)route();
  }).catch(function(er){btn.disabled=false;btn.textContent=label;err.textContent=er.message;});
}
function renderAuth(){
  var el=document.getElementById('auth-area');if(!el)return;
  el.innerHTML=state.user?'<a class="auth-user" href="#mypage">'+esc(state.user.name)+'님</a><button class="btn sm" type="button" data-act="logout">로그아웃</button>'
    :'<a class="btn sm primary" href="#login">로그인</a>';
}

/* =====================================================================
   7-3. [화면 ⑤] 로컬 MCP 커넥터 다운로드
   ===================================================================== */
function isWindows(){
  var u=(navigator.userAgent||'')+' '+(navigator.platform||'');
  return /Win/i.test(u);
}
function viewConnector(){
  var C=CFG.connector||{version:'',files:{}};
  var cards=Object.keys(C.files).map(function(k){
    var f=C.files[k],fname=f.filename||'AgentMarketplaceMCP-Setup.exe',btn;
    if(f.url)btn='<a class="btn primary" href="'+esc(f.url)+'" download="'+esc(fname)+'">다운로드</a>';
    else if(CFG.useMock)btn='<button class="btn primary" type="button" data-act="conn-sample" data-os="'+esc(k)+'">다운로드 (샘플)</button>';
    else btn='<button class="btn" type="button" disabled>배포 파일 준비 중</button>';
    return '<div class="card os-card recommended"><h3>'+esc(f.label)+'</h3>'
      +'<p class="muted mono" style="font-size:.85rem;overflow-wrap:anywhere">'+esc(fname)+(f.size?' · '+esc(f.size):'')+'</p>'+btn+'</div>';}).join('');
  app.innerHTML='<div class="page-head"><h1>로컬 MCP 커넥터</h1><p class="muted">웹에서 받은 에이전트(agent.json)를 내 컴퓨터에 설치하고, Claude나 Gemini 같은 외부 AI에서 쓸 수 있게 연결해 주는 프로그램입니다.</p></div>'
   +(isWindows()?'':'<div class="banner" style="margin:0 0 16px">지금 사용 중인 컴퓨터는 Windows가 아닌 것 같습니다. 커넥터는 현재 Windows 11에서만 설치하고 실행할 수 있습니다.</div>')
   +'<div class="row" style="margin-bottom:14px"><span class="badge ok">최신 v'+esc(C.version)+'</span><span class="badge warn">Windows 11 전용</span>'+(C.releasedAt?'<span class="muted" style="font-size:.9rem">배포일 '+esc(C.releasedAt)+'</span>':'')+'</div>'
   +'<div class="grid os-grid">'+cards+'</div>'
   +'<h2 class="sec">설치부터 연결까지</h2><ol class="steps panel">'
   +'<li><strong>커넥터 설치 파일을 받아 설치합니다.</strong><span class="muted">위에서 AgentMarketplaceMCP-Setup.exe를 받아 Windows 11에서 실행하세요.</span></li>'
   +'<li><strong>웹에서 사용할 에이전트의 agent.json을 받습니다.</strong><span class="muted"><a href="#browse" style="text-decoration:underline">에이전트 목록</a>에서 MCP 지원 에이전트를 고르고 상세 화면의 <strong>agent.json 받기 (MCP 커넥터용)</strong> 버튼을 누르세요. (원본 ZIP을 주는 “패키지 다운로드”가 아닙니다.)</span></li>'
   +'<li><strong>커넥터에 에이전트를 가져옵니다.</strong><span class="muted">커넥터의 에이전트 관리 화면에서 가져오기를 눌러 받아 둔 agent.json을 선택하면 설치됩니다.</span></li>'
   +'<li><strong>커넥터에서 외부 연결을 시작합니다.</strong><span class="muted">커넥터의 외부 연결 시작 버튼을 누릅니다.</span></li>'
   +'<li><strong>외부 MCP 주소를 복사해 Claude나 Gemini에 등록합니다.</strong><span class="muted">커넥터에 표시되는 외부 MCP 주소를 복사해 Claude나 Gemini의 커스텀 커넥터로 추가하세요.</span></li>'
   +'<li><strong>OAuth 로그인 또는 토큰 입력을 마칩니다.</strong><span class="muted">인증까지 끝나야 연결이 완료됩니다.</span></li></ol>'
   +'<h2 class="sec">웹과 커넥터는 어떻게 이어지나요?</h2>'
   +'<div class="panel stack" style="gap:8px"><p>이 웹은 커넥터를 직접 호출하거나 조작하지 않습니다. 웹과 커넥터를 잇는 것은 <span class="mono">agent.json 받기</span> 버튼으로 내려받은 파일뿐이며, 이 파일을 커넥터에 직접 가져와야 에이전트가 설치됩니다.</p>'
   +'<div><a class="btn" href="#browse">에이전트 둘러보기</a></div></div>';
}

/* =====================================================================
   8. 이벤트 처리 + 해시 라우터
   ===================================================================== */
document.addEventListener('click',function(e){
  var b=e.target.closest('[data-act]');if(!b)return;
  var act=b.getAttribute('data-act'),id=b.getAttribute('data-id'),a=id&&find(id);
  if(act==='cat'){state.cat=b.getAttribute('data-cat');paintChips();paintResults();}
  else if(act==='mcp'){state.mcpOnly=!state.mcpOnly;paintChips();fetchBrowse();}
  else if(act==='tab'){state.tab=b.getAttribute('data-tab');paintPanel(find(document.getElementById('panel').getAttribute('data-id')));}
  else if(act==='retry'){route();}
  else if(act==='dl'||act==='update'){download(id,b);}
  else if(act==='dl-json'){download(id,b,'mcp');}
  else if(act==='updateall'){
    var p=Promise.resolve();
    agents.filter(function(x){return stateOf(x)==='outdated';}).forEach(function(x){p=p.then(function(){return download(x.id,null);});});
    p.then(function(){toast('모든 에이전트를 최신 버전으로 다시 받았습니다');});
  }
  else if(act==='remove'){delete state.dl[id];saveDl();toast('다운로드 기록을 지웠습니다');updateNav();renderMypage();}
  else if(act==='del-ask'&&a){
    document.getElementById('del-zone').innerHTML='<div class="del-confirm"><p><strong>'+esc(a.name)+'</strong>을(를) 삭제할까요?<br><span class="muted">서버에서 삭제되며 되돌릴 수 없습니다.</span></p>'
      +'<div class="row"><button class="btn sm danger-fill" type="button" data-act="del-confirm" data-id="'+esc(id)+'">삭제</button><button class="btn sm" type="button" data-act="del-cancel" data-id="'+esc(id)+'">취소</button></div></div>';
  }
  else if(act==='del-cancel'&&a){document.getElementById('del-zone').innerHTML=manageBtns(a);}
  else if(act==='del-confirm'&&a){
    b.disabled=true;b.textContent='삭제 중…';
    API.remove(a.id).then(function(){
      var i=agents.indexOf(a);if(i>-1)agents.splice(i,1);
      browseList=browseList.filter(function(x){return x!==a;});
      delete state.dl[sid(a.id)];saveDl();
      state.mine=state.mine.filter(function(x){return x!==sid(a.id);});saveMine();
      toast(a.name+' 삭제됨');updateNav();location.hash='browse';
    }).catch(function(err){toast(err.message);b.disabled=false;b.textContent='삭제';});
  }
  else if(act==='send-code'){
    var em=val('a-email'),emErr=document.getElementById('a-email-err');
    if(!EMAIL_RE.test(em)){emErr.textContent='올바른 이메일 주소를 입력해 주세요.';document.getElementById('a-email').focus();return;}
    emErr.textContent='';b.disabled=true;b.textContent='보내는 중…';
    API.sendVerification(em).then(function(){
      toast('인증 메일을 보냈습니다. 메일함을 확인해 주세요.');
      var left=30;
      (function tick(){
        if(!document.body.contains(b))return;
        if(left<=0){b.disabled=false;b.textContent='인증 메일 다시 보내기';return;}
        b.textContent='다시 보내기 ('+left+')';left--;setTimeout(tick,1000);
      })();
    }).catch(function(er){toast(er.message);b.disabled=false;b.textContent='인증 메일 보내기';});
  }
  else if(act==='logout'){doLogout();}
  else if(act==='authtab'){state.authTab=b.getAttribute('data-authtab');viewLogin();}
  else if(act==='conn-sample'){
    var C=CFG.connector,f=C.files[b.getAttribute('data-os')];
    API.saveBlob(new Blob(['샘플 파일입니다.\n'],{type:'text/plain'}),(f.filename||'AgentMarketplaceMCP-Setup.exe')+'.sample.txt');
    toast('샘플 파일을 받았습니다');
  }
  else if(act==='copy'){
    var text=b.getAttribute('data-text');
    (navigator.clipboard?navigator.clipboard.writeText(text):Promise.reject()).then(function(){toast('복사했습니다');},function(){toast('복사하지 못했습니다.');});
  }
  else if(act==='rmtag'){state.tags=state.tags.filter(function(t){return t!==b.getAttribute('data-tag');});paintTags();paintPreview();}
  else if(act==='rmreqtool'){state.reqTools=state.reqTools.filter(function(t){return t!==b.getAttribute('data-tool');});paintReqTools();}
});

document.addEventListener('submit',function(e){
  if(e.target.id==='auth-form'){e.preventDefault();submitAuth();return;}
  if(e.target.id!=='newver-form')return;
  e.preventDefault();
  var a=find(document.getElementById('panel').getAttribute('data-id')),v=val('nv-v'),ok=true;
  var ev=document.getElementById('nv-v-err'),btn=e.target.querySelector('[type="submit"]');ev.textContent='';
  if(!isSemver(v)){ev.textContent='1.0.0 같은 형식으로 입력해 주세요.';ok=false;}
  else if(cmp(v,latest(a).v)<=0){ev.textContent='현재 최신 v'+latest(a).v+'보다 큰 버전이어야 합니다.';ok=false;}
  var fi=document.getElementById('nv-f'),nf=fi&&fi.files&&fi.files[0],ef=document.getElementById('nv-f-err');ef.textContent='';
  if(!nf){ef.textContent='새 버전의 패키지 파일(.zip 또는 .tar.gz)을 첨부해 주세요.';ok=false;}
  else if(!isValidPackageFile(nf)){ef.textContent='ZIP(.zip) 또는 TAR.GZ(.tar.gz) 파일만 올릴 수 있습니다.';ok=false;}
  if(!ok)return;
  btn.disabled=true;btn.textContent='배포 중…';
  var inV=validateJsonSchema(a.inputSchema),outV=validateJsonSchema(a.outputSchema);
  API.createVersion(a.id,{
    id:a.id,name:a.name,summary:a.description,version:v,prompt:a.prompt,
    inputSchemaObj:inV.ok?inV.value:{type:'object',properties:{},required:[]},
    outputSchemaObj:outV.ok?outV.value:{type:'object',properties:{},required:[]},
    requiredModel:a.requiredModel,requiredTools:a.tools,browserSupport:a.browserSupport,mcpSupport:a.mcp
  },nf).then(function(res){
    upsert(res);toast('v'+v+' 배포 완료');updateNav();viewDetail(find(a.id));
  }).catch(function(err){toast(err.message);btn.disabled=false;btn.textContent='배포하기';});
});

function updateNav(){
  var n=state.user?updateCount():0,c=document.getElementById('nav-count');c.textContent=n;c.hidden=!n;
  renderAuth();
}
function refreshView(){
  var h=location.hash.slice(1);
  if(h.indexOf('agent-')===0){var a=find(decodeURIComponent(h.slice(6)));if(a)viewDetail(a);}
  else if(h==='mypage'&&listLoaded&&state.user)renderMypage();
}
function route(){
  routeToken++;
  var h=location.hash.slice(1)||'browse';
  var key=(h.indexOf('agent-')===0||h.indexOf('edit-')===0)?'browse':h;
  Array.prototype.forEach.call(document.querySelectorAll('[data-nav]'),function(a){
    if(a.getAttribute('data-nav')===key)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  if(h==='register')viewRegister(null);
  else if(h==='mypage')viewMypage();
  else if(h==='downloads'){location.hash='mypage';}
  else if(h==='login')viewLogin();
  else if(h==='connector')viewConnector();
  else if(h.indexOf('agent-')===0)showDetail(decodeURIComponent(h.slice(6)));
  else if(h.indexOf('edit-')===0)showEdit(decodeURIComponent(h.slice(5)));
  else viewBrowse();
}
window.addEventListener('hashchange',function(){state.tab='overview';route();window.scrollTo(0,0);});

function start(){
  if(CFG.useMock)document.getElementById('mode-banner').hidden=false;
  updateNav();
  ensureAgents().then(updateNav).catch(function(){});
  route();
}
API.onUnauthorized=function(){
  if(!state.user)return;
  clearSession();toast('로그인이 만료되었습니다. 다시 로그인해 주세요.');state.afterLogin='';location.hash='login';
};
if(API.hasSession()){
  API.me().then(function(u){setSession(u);}).catch(function(){API.setToken('');}).then(start);
}else start();
})();
