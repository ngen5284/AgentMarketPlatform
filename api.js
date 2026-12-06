/* =====================================================================
   AgentHub API 계층
   - 백엔드와 주고받는 모든 통신은 이 파일에서만 합니다.
   ===================================================================== */
(function(){
'use strict';

var CFG=Object.assign({useMock:false,baseUrl:'http://localhost:8080',manageAll:true,useCookies:false},window.AGENTHUB_CONFIG||{});

/* FormData 파트(key) 이름 및 스키마 전송 방식 (백엔드 확정 명세 반영) */
var FORM_KEYS = {
  json: 'agent',          // JSON (application/json) - Agent 메타데이터
  file: 'file',           // File - ZIP 또는 TAR.GZ 압축파일
  stringifySchema: false  // JSON Object 그대로 전송
};

/* ---------- 로그인 토큰 ---------- */
var TK='agenthub.token.'+(CFG.useMock?'mock':'api');
function getToken(){try{return localStorage.getItem(TK)||'';}catch(e){return '';}}
function setToken(t){try{if(t)localStorage.setItem(TK,t);else localStorage.removeItem(TK);}catch(e){}}
function authHeaders(h){h=h||{};var t=getToken();if(t)h['Authorization']='Bearer '+t;return h;}
function credMode(){return CFG.useCookies?'include':'same-origin';}

function apiError(status,message){var e=new Error(message);e.status=status;return e;}
function netError(){return apiError(0,'서버에 연결할 수 없습니다. 백엔드가 실행 중인지, 주소('+(CFG.baseUrl||'같은 서버')+')와 CORS 설정을 확인해 주세요.');}

/* ---------- 응답 → 화면용 객체 ---------- */
function pick(o,keys,def){for(var i=0;i<keys.length;i++){var v=o[keys[i]];if(v!==undefined&&v!==null&&v!=='')return v;}return def;}
function toArr(v){
  if(Array.isArray(v))return v;
  if(typeof v==='string'&&v.trim())return v.split(',').map(function(s){return s.trim();}).filter(Boolean);
  return [];
}
function toStr(x){return typeof x==='string'?x:(x&&(x.name||x.title||x.label))||JSON.stringify(x);}
function day(s){return s?String(s).slice(0,10):'';}
function cmpVer(a,b){
  var x=String(a).split('.'),y=String(b).split('.');
  for(var i=0;i<3;i++){var p=parseInt(x[i],10)||0,q=parseInt(y[i],10)||0;if(p!==q)return p-q;}
  return 0;
}
function formatSchema(v){
  if(!v)return '{\n  "type": "object",\n  "properties": {},\n  "required": []\n}';
  if(typeof v==='string'){try{return JSON.stringify(JSON.parse(v),null,2);}catch(e){return v;}}
  return JSON.stringify(v,null,2);
}

function normalize(raw){
  var description=String(pick(raw,['description','desc','detail'],''));
  var version=String(pick(raw,['version','latestVersion'],'1.0.0'));
  var updated=day(pick(raw,['updatedAt','updated_at','modifiedAt','lastUpdated','createdAt','created_at'],''));
  var versions=(Array.isArray(raw.versions)&&raw.versions.length)?raw.versions.map(function(x){
    return {v:String(pick(x,['version','v'],version)),date:day(pick(x,['releasedAt','createdAt','date'],updated)),
      notes:String(pick(x,['changeLog','notes','description'],'')),size:Number(pick(x,['size','sizeKb'],0))||0};
  }):[{v:version,date:updated,notes:String(pick(raw,['changeLog','releaseNotes'],'')),size:Number(pick(raw,['size','sizeKb'],0))||0}];
  versions.sort(function(a,b){return cmpVer(b.v,a.v);});

  var mcpFlag=pick(raw,['mcpSupport','mcpSupported','mcp','isMcp','supportsMcp'],undefined);
  var browserFlag=pick(raw,['browserSupport','browserSupported','browser'],false);
  var tools=toArr(pick(raw,['requiredTools','tools','capabilities','features'],[])).map(toStr);

  return {
    id:pick(raw,['id','agentId','agent_id'],''),
    name:String(pick(raw,['name','agentName','title'],'(이름 없음)')),
    description:description,
    summary:String(pick(raw,['summary','shortDescription','tagline'],description.length>80?description.slice(0,80)+'…':description)),
    detailDescription:String(pick(raw,['detailDescription'],'')),
    category:String(pick(raw,['category','type'],'기타')),
    tags:toArr(pick(raw,['tags','keywords'],[])).map(String),
    publisher:String(pick(raw,['author','publisher','owner','createdBy','developer'],'알 수 없음')),
    license:String(pick(raw,['license'],'-')),
    compat:String(pick(raw,['requiredModel','runtime','compat','environment'],'-')),
    requiredModel:String(pick(raw,['requiredModel'],'')),
    prompt:String(pick(raw,['prompt','systemPrompt'],'')),
    inputSchema:formatSchema(pick(raw,['inputSchema'],null)),
    outputSchema:formatSchema(pick(raw,['outputSchema'],null)),
    tools:tools,
    browserSupport:browserFlag===true||browserFlag==='true'||browserFlag===1,
    mcp:mcpFlag===undefined?undefined:(mcpFlag===true||mcpFlag==='true'||mcpFlag===1),
    downloads:Number(pick(raw,['downloadCount','downloads','download_count'],0))||0,
    rating:Number(pick(raw,['rating','averageRating'],0))||0,
    reviews:Number(pick(raw,['reviewCount','reviews'],0))||0,
    versions:versions
  };
}

/* ---------- 화면 입력 → 백엔드 요청 본문 ---------- */
function toPayload(f){
  var inSchema = FORM_KEYS.stringifySchema ? JSON.stringify(f.inputSchemaObj) : f.inputSchemaObj;
  var outSchema = FORM_KEYS.stringifySchema ? JSON.stringify(f.outputSchemaObj) : f.outputSchemaObj;

  var p = {
    id: f.id,
    agentId: f.id,
    name: f.name,
    version: f.version,
    description: f.summary, // 한 줄 소개를 Backend의 description 필드와 연동
    prompt: f.prompt,
    inputSchema: inSchema,
    outputSchema: outSchema,
    requiredModel: f.requiredModel || '',
    requiredTools: f.requiredTools || [],
    browserSupport: !!f.browserSupport,
    mcpSupport: !!f.mcpSupport
  };
  if(f.changeLog) p.changeLog = f.changeLog;
  return p;
}

/* ---------- 응답 포장 벗기기 ---------- */
function unwrapList(r){
  if(Array.isArray(r))return r;
  if(r&&typeof r==='object'){var k=['data','content','agents','items','result'];for(var i=0;i<k.length;i++){if(Array.isArray(r[k[i]]))return r[k[i]];}}
  return [];
}
function unwrapOne(r){
  if(r&&typeof r==='object'&&!Array.isArray(r)){var k=['data','agent','result'];for(var i=0;i<k.length;i++){var v=r[k[i]];if(v&&typeof v==='object'&&!Array.isArray(v))return v;}}
  return r;
}
function hasId(o){return o&&typeof o==='object'&&pick(o,['id','agentId','agent_id'],undefined)!==undefined;}

/* ---------- 공통 JSON 요청 ---------- */
function request(method,path,body){
  if(CFG.useMock){
    return window.AgentMock.handle(method,path,body,getToken()).catch(function(e){
      if(e.status===401&&getToken()&&window.AgentAPI.onUnauthorized)window.AgentAPI.onUnauthorized();
      throw e;});
  }
  var opt={method:method,headers:authHeaders({'Accept':'application/json'}),credentials:credMode()};
  if(body!==undefined){opt.headers['Content-Type']='application/json';opt.body=JSON.stringify(body);}
  return fetch(CFG.baseUrl+path,opt).catch(function(){throw netError();}).then(handleResponse);
}

/* ---------- Multipart(JSON + 파일) 요청 ---------- */
function requestMultipart(method,path,payload,file){
  if(CFG.useMock){
    return window.AgentMock.handle(method,path,payload,getToken());
  }
  var fd=new FormData();
  fd.append(FORM_KEYS.json,new Blob([JSON.stringify(payload)],{type:'application/json'}));
  if(file){
    fd.append(FORM_KEYS.file,file);
  }
  var opt={
    method:method,
    headers:authHeaders({'Accept':'application/json'}),
    credentials:credMode(),
    body:fd
  };
  return fetch(CFG.baseUrl+path,opt).catch(function(){throw netError();}).then(handleResponse);
}

function handleResponse(res){
  if(!res.ok){
    if(res.status===401&&getToken()&&window.AgentAPI.onUnauthorized)window.AgentAPI.onUnauthorized();
    return res.text().then(function(t){
      var m='';try{var j=JSON.parse(t);m=j.message||j.error||'';}catch(e){}
      throw apiError(res.status,m||('요청에 실패했습니다 (HTTP '+res.status+')'));
    });
  }
  if(res.status===204)return null;
  return res.text().then(function(t){if(!t)return null;try{return JSON.parse(t);}catch(e){return t;}});
}

function saveBlob(blob,name){
  var url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;document.body.appendChild(a);a.click();document.body.removeChild(a);
  setTimeout(function(){URL.revokeObjectURL(url);},1000);
}

function normUser(o,fallback){
  var u=(o&&typeof o==='object')?o:{},un=String(pick(u,['username','loginId','email','userId'],fallback||''));
  return {id:String(pick(u,['id','userId','memberId'],un)),username:un,name:String(pick(u,['name','nickname','displayName'],un))};
}

/* ---------- 외부 공개 함수 ---------- */
window.AgentAPI={
  config:CFG,
  cmpVer:cmpVer,
  saveBlob:saveBlob,
  getToken:getToken,
  setToken:setToken,
  onUnauthorized:null,

  login:function(username,password){
    return request('POST','/api/auth/login',{username:username,password:password}).then(function(r){
      r=r||{};setToken(String(pick(r,['token','accessToken','access_token','jwt'],'')));
      return normUser(r.user||r.member||r,username);
    }).catch(function(e){
      if((e.status===401||e.status===403)&&/^요청에 실패/.test(e.message))e.message='아이디 또는 비밀번호가 올바르지 않습니다.';
      throw e;});
  },
  signup:function(username,password,name){
    return request('POST','/api/auth/signup',{username:username,password:password,name:name}).then(function(){return null;});
  },
  me:function(){return request('GET','/api/auth/me').then(function(r){return normUser(unwrapOne(r));});},
  logout:function(){
    var done=function(){setToken('');};
    return request('POST','/api/auth/logout').then(done,done);
  },
  hasSession:function(){return !!getToken()||CFG.useCookies;},

  list:function(keyword){
    return request('GET','/api/agents'+(keyword?'?keyword='+encodeURIComponent(keyword):'')).then(function(r){return unwrapList(r).map(normalize);});
  },
  listMcp:function(){
    return request('GET','/api/mcp/agents').then(function(r){return unwrapList(r).map(normalize);});
  },
  get:function(id){
    return request('GET','/api/agents/'+encodeURIComponent(id)).then(function(r){return normalize(unwrapOne(r));});
  },
  create:function(form){
    return requestMultipart('POST','/api/agents',toPayload(form),form.file).then(function(r){
      var o=unwrapOne(r);
      if(hasId(o))return normalize(o);
      return window.AgentAPI.list().then(function(l){
        var m=l.filter(function(a){return sid(a.id)===sid(form.id)||a.name===form.name;});
        return m[m.length-1]||null;
      });
    });
  },
  update:function(id,form){
    return request('PUT','/api/agents/'+encodeURIComponent(id),toPayload(form)).then(function(r){
      var o=unwrapOne(r);
      return hasId(o)?normalize(o):window.AgentAPI.get(id);
    });
  },
  remove:function(id){
    return request('DELETE','/api/agents/'+encodeURIComponent(id)).then(function(){return null;});
  },
  download:function(id,fallbackName){
    var p;
    if(CFG.useMock){
      p=window.AgentMock.handle('GET','/api/agents/'+encodeURIComponent(id)+'/download',undefined,getToken()).then(function(o){
        return {blob:new Blob([JSON.stringify(o,null,2)],{type:'application/json'}),name:null};});
    }else{
      p=fetch(CFG.baseUrl+'/api/agents/'+encodeURIComponent(id)+'/download',{headers:authHeaders(),credentials:credMode()}).catch(function(){throw netError();}).then(function(res){
        if(!res.ok)throw apiError(res.status,'다운로드에 실패했습니다 (HTTP '+res.status+')');
        var cd=res.headers.get('Content-Disposition')||'',m=/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
        return res.blob().then(function(b){return {blob:b,name:m?decodeURIComponent(m[1]):null};});
      });
    }
    return p.then(function(r){saveBlob(r.blob,r.name||fallbackName||'agent.json');});
  },
  downloadUrl:function(id){return (CFG.useMock?'http://localhost:8080':(CFG.baseUrl||location.origin))+'/api/agents/'+encodeURIComponent(id)+'/download';}
};
function sid(x){return String(x);}
})();
