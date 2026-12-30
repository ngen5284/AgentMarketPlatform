/* =====================================================================
   AgentHub API 계층
   - 백엔드와 주고받는 모든 통신은 이 파일에서만 합니다.
   ===================================================================== */
(function(){
'use strict';

var CFG=Object.assign({useMock:false,baseUrl:'http://localhost:8080',manageAll:false,useCookies:true},window.AGENTHUB_CONFIG||{});

/* FormData 파트(key) 이름 및 스키마 전송 방식 (백엔드 확정 명세 반영) */
var FORM_KEYS = {
  json: 'agent',          // JSON (application/json) - Agent 메타데이터
  file: 'file',           // File - ZIP 또는 TAR.GZ 압축파일
  stringifySchema: false  // JSON Object 그대로 전송
};

/* 인증 API 주소 (백엔드 주소가 다르면 여기만 고치세요)
   sendCode: 회원가입용 이메일 인증 메일 발송. 빈 문자열('')이면 화면에서 "인증 메일 보내기" 버튼을 숨깁니다. */
var AUTH = {
  login:    '/api/auth/login',
  signup:   '/api/auth/signup',
  me:       '/api/auth/me',
  logout:   '/api/auth/logout',
  sendCode: '/api/auth/email/send-code',     // 인증 메일(6자리 코드) 발송: {email, purpose:'SIGNUP'}
  verifyCode: '/api/auth/email/verify-code', // 코드 확인 → verificationToken 발급: {email, code, purpose:'SIGNUP'}
  csrf:     '/api/auth/csrf'          // CSRF 토큰을 내려주는 주소(추정). 쿠키(XSRF-TOKEN)나 응답 헤더로 받는 백엔드면 ''로 두세요.
};
Object.assign(AUTH,CFG.authPaths||{});   // config.js의 authPaths로도 덮어쓸 수 있습니다

/* ---------- 로그인 토큰 ---------- */
var TK='agenthub.token.'+(CFG.useMock?'mock':'api');
function getToken(){try{return localStorage.getItem(TK)||'';}catch(e){return '';}}
function setToken(t){try{if(t)localStorage.setItem(TK,t);else localStorage.removeItem(TK);}catch(e){}}
function authHeaders(h){h=h||{};var t=getToken();if(t)h['Authorization']='Bearer '+t;return h;}
function credMode(){return CFG.useCookies?'include':'same-origin';}

/* ---------- CSRF (Session 쿠키 방식에서 POST/PUT/DELETE에 필요) ----------
   토큰을 얻는 순서: ① 로그인·me 응답 헤더/본문 ② XSRF-TOKEN 쿠키(같은 출처일 때만 읽힘) ③ AUTH.csrf 주소 호출 */
var CSRF={token:'',header:'X-CSRF-TOKEN',pending:null};
function resetCsrf(){CSRF.token='';CSRF.pending=null;}
function needCsrf(method){return CFG.useCookies&&method!=='GET'&&method!=='HEAD';}
function cookieCsrf(){try{var m=/(?:^|;\s*)XSRF-TOKEN=([^;]+)/.exec(document.cookie);return m?decodeURIComponent(m[1]):'';}catch(e){return '';}}
function grabCsrf(res){
  var h=res&&res.headers,n=['X-CSRF-TOKEN','X-XSRF-TOKEN'];
  if(!h)return;
  for(var i=0;i<n.length;i++){var v=h.get(n[i]);if(v){CSRF.token=v;CSRF.header=n[i];return;}}
}
function grabCsrfBody(b,plainToken){
  if(!b||typeof b!=='object')return;
  var o=(b.data&&typeof b.data==='object')?b.data:b;
  var t=pick(o,plainToken?['csrfToken','csrf','_csrf','token']:['csrfToken','csrf','_csrf'],'');
  if(t&&typeof t==='object')t=t.token||'';
  if(t){CSRF.token=String(t);var hn=pick(o,['headerName','header'],'');if(hn)CSRF.header=String(hn);}
}
function ensureCsrf(){
  if(CSRF.token)return Promise.resolve();
  var c=cookieCsrf();
  if(c){CSRF.token=c;CSRF.header='X-XSRF-TOKEN';return Promise.resolve();}
  if(!AUTH.csrf)return Promise.resolve();
  if(!CSRF.pending){
    CSRF.pending=fetch(CFG.baseUrl+AUTH.csrf,{headers:{'Accept':'application/json'},credentials:'include'}).then(function(res){
      grabCsrf(res);if(CSRF.token||!res.ok)return;
      return res.json().then(function(j){grabCsrfBody(j,true);});
    }).catch(function(){}).then(function(){CSRF.pending=null;});
  }
  return CSRF.pending;
}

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

function who(v){return (v&&typeof v==='object')?String(pick(v,['nickname','name','email','id'],'알 수 없음')):String(v);}
function ownerOf(raw){
  var ow=['owner','createdBy','author','publisher'].map(function(k){return raw[k];}).filter(function(v){return v&&typeof v==='object';})[0]||{};
  return {
    id:String(pick(ow,['id','userId','memberId'],pick(raw,['ownerId','createdById','authorId','memberId','userId'],''))),
    email:String(pick(ow,['email'],pick(raw,['ownerEmail','createdByEmail','authorEmail'],'')))
  };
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
    name:String(pick(raw,['agentName','name','title'],'(이름 없음)')),
    description:description,
    summary:String(pick(raw,['summary','shortDescription','tagline'],description.length>80?description.slice(0,80)+'…':description)),
    detailDescription:String(pick(raw,['detailDescription'],'')),
    category:String(pick(raw,['category','type'],'기타')),
    tags:toArr(pick(raw,['tags','keywords'],[])).map(String),
    publisher:who(pick(raw,['author','publisher','owner','createdBy','developer','ownerNickname'],'알 수 없음')),
    ownerId:ownerOf(raw).id,
    ownerEmail:ownerOf(raw).email,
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
    agentName: f.name,       // 백엔드 필수 필드명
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
  return p;
}

/* 일반 수정(PUT)은 이름·소개만 허용: 버전/프롬프트/스키마 등 실행 설정을 보내면 백엔드가 409로 거부합니다 */
function toUpdatePayload(f){return {agentName:f.name,description:f.summary};}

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

/* ---------- 공통 요청 (JSON 또는 FormData) ---------- */
function send(method,path,body,isForm,retried){
  var pre=needCsrf(method)?ensureCsrf():Promise.resolve();
  return pre.then(function(){
    var opt={method:method,headers:authHeaders({'Accept':'application/json'}),credentials:credMode()};
    if(needCsrf(method)&&CSRF.token)opt.headers[CSRF.header]=CSRF.token;
    if(isForm)opt.body=body;
    else if(body!==undefined){opt.headers['Content-Type']='application/json';opt.body=JSON.stringify(body);}
    return fetch(CFG.baseUrl+path,opt).catch(function(){throw netError();});
  }).then(function(res){
    if(res.status===403&&needCsrf(method)&&!retried){resetCsrf();return send(method,path,body,isForm,true);}  /* 토큰이 낡았을 수 있어 새로 받아 1회 재시도 */
    grabCsrf(res);
    return handleResponse(res);
  });
}
function request(method,path,body){
  if(CFG.useMock){
    return window.AgentMock.handle(method,path,body,getToken()).catch(function(e){
      if(e.status===401&&getToken()&&window.AgentAPI.onUnauthorized)window.AgentAPI.onUnauthorized();
      throw e;});
  }
  return send(method,path,body,false);
}

/* ---------- Multipart(JSON + 파일) 요청 ---------- */
function requestMultipart(method,path,payload,file){
  if(CFG.useMock){
    return window.AgentMock.handle(method,path,payload,getToken());
  }
  var fd=new FormData();
  fd.append(FORM_KEYS.json,new Blob([JSON.stringify(payload)],{type:'application/json'}));
  if(file)fd.append(FORM_KEYS.file,file);
  return send(method,path,fd,true);
}

function handleResponse(res){
  if(!res.ok){
    if(res.status===401&&(getToken()||CFG.useCookies)&&window.AgentAPI.onUnauthorized)window.AgentAPI.onUnauthorized();
    return res.text().then(function(t){
      var m='';try{var j=JSON.parse(t);m=j.message||j.error||'';}catch(e){}
      if(!m&&res.status===401)m='로그인이 필요합니다.';
      if(!m&&res.status===403)m='권한이 없습니다. 로그인했는지, 본인이 등록한 에이전트(또는 관리자)인지 확인해 주세요. (HTTP 403)';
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
  var u=(o&&typeof o==='object')?o:{},em=String(pick(u,['email','username','loginId','userId'],fallback||''));
  var role=u.role!==undefined?u.role:(u.roles!==undefined?u.roles:(u.authorities||''));
  role=Array.isArray(role)?role.map(function(x){return typeof x==='string'?x:(x&&(x.authority||x.name))||'';}).join(','):String(role||'');
  return {id:String(pick(u,['id','userId','memberId'],em)),email:em,username:em,name:String(pick(u,['nickname','name','displayName'],em)),role:role,isAdmin:/ADMIN/i.test(role)};
}

/* ---------- 외부 공개 함수 ---------- */
window.AgentAPI={
  config:CFG,
  cmpVer:cmpVer,
  saveBlob:saveBlob,
  getToken:getToken,
  setToken:setToken,
  onUnauthorized:null,

  authPaths:AUTH,

  /* 로그인: 백엔드 형식 {email, password} */
  login:function(email,password){
    return request('POST',AUTH.login,{email:email,password:password}).then(function(r){
      /* 백엔드는 Session 쿠키 + 사용자 정보를 돌려줍니다 (토큰이 오면 그것도 보관) */
      r=(r&&typeof r==='object')?r:{};setToken(String(pick(r,['token','accessToken','access_token','jwt'],'')));
      resetCsrf();grabCsrfBody(r,false);   // 로그인 후 CSRF 토큰이 바뀔 수 있어 새로 받습니다
      return normUser(r.user||r.member||(r.data&&typeof r.data==='object'?(r.data.user||r.data):null)||r,email);
    }).catch(function(e){
      if((e.status===401||e.status===403)&&/^요청에 실패/.test(e.message))e.message='이메일 또는 비밀번호가 올바르지 않습니다.';
      throw e;});
  },
  /* 회원가입: 백엔드 형식 {email, password, nickname, verificationToken} */
  signup:function(email,password,nickname,verificationToken){
    return request('POST',AUTH.signup,{email:email,password:password,nickname:nickname,verificationToken:verificationToken}).then(function(){return null;});
  },
  /* 이메일 인증 메일 발송: {email} */
  sendVerification:function(email){
    return request('POST',AUTH.sendCode,{email:email,purpose:'SIGNUP'}).then(function(){return null;});
  },
  /* 메일로 받은 6자리 코드 확인 → verificationToken 반환 */
  verifyCode:function(email,code){
    return request('POST',AUTH.verifyCode,{email:email,code:code,purpose:'SIGNUP'}).then(function(r){
      var o=(r&&typeof r==='object')?(r.data&&typeof r.data==='object'?r.data:r):{};
      var t=typeof r==='string'?r:String(pick(o,['verificationToken','token'],''));
      if(!t)throw apiError(0,'인증 토큰을 받지 못했습니다. 응답 형식을 확인해 주세요.');
      return t;
    });
  },
  me:function(){return request('GET',AUTH.me).then(function(r){grabCsrfBody(r,false);return normUser((r&&(r.user||r.member))||unwrapOne(r));});},
  logout:function(){
    var done=function(){setToken('');resetCsrf();};
    return request('POST',AUTH.logout).then(done,done);
  },
  hasSession:function(){return !!getToken()||CFG.useCookies;},

  list:function(keyword){
    return request('GET','/api/agents'+(keyword?'?keyword='+encodeURIComponent(keyword):'')).then(function(r){return unwrapList(r).map(normalize);});
  },
  listMcp:function(){
    return request('GET','/api/mcp/agents').then(function(r){return unwrapList(r).map(normalize);});
  },
  get:function(id){
    /* 상세 + 버전 이력(GET /api/agents/{id}/versions)을 함께 받습니다. 버전 이력 호출이 실패해도 상세는 보여줍니다 */
    var enc=encodeURIComponent(id);
    return Promise.all([
      request('GET','/api/agents/'+enc),
      request('GET','/api/agents/'+enc+'/versions').then(unwrapList,function(){return [];})
    ]).then(function(r){
      var raw=unwrapOne(r[0]);
      if(r[1].length&&raw&&typeof raw==='object')raw=Object.assign({},raw,{versions:r[1]});
      return normalize(raw);
    });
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
    return request('PUT','/api/agents/'+encodeURIComponent(id),toUpdatePayload(form)).then(function(r){
      var o=unwrapOne(r);
      return hasId(o)?normalize(o):window.AgentAPI.get(id);
    });
  },
  /* 새 버전 배포: POST /api/agents/{id}/versions (agent JSON + 새 패키지 파일, multipart) */
  createVersion:function(id,form,file){
    return requestMultipart('POST','/api/agents/'+encodeURIComponent(id)+'/versions',toPayload(form),file).then(function(){return window.AgentAPI.get(id);});
  },
  remove:function(id){
    return request('DELETE','/api/agents/'+encodeURIComponent(id)).then(function(){return null;});
  },
  /* kind: 'package'(원본 ZIP/TAR.GZ, /download) | 'mcp'(커넥터용 agent.json, /mcp-package) */
  download:function(id,fallbackName,kind){
    var path='/api/agents/'+encodeURIComponent(id)+(kind==='mcp'?'/mcp-package':'/download'),p;
    if(CFG.useMock){
      p=window.AgentMock.handle('GET',path,undefined,getToken()).then(function(o){
        return {blob:new Blob([JSON.stringify(o,null,2)],{type:'application/json'}),name:null};});
    }else{
      p=fetch(CFG.baseUrl+path,{headers:authHeaders(),credentials:credMode()}).catch(function(){throw netError();}).then(function(res){
        if(!res.ok){
          if(res.status===401&&(getToken()||CFG.useCookies)&&window.AgentAPI.onUnauthorized)window.AgentAPI.onUnauthorized();
          throw apiError(res.status,res.status===404&&kind==='mcp'?'이 에이전트는 MCP용 agent.json을 제공하지 않습니다.':'다운로드에 실패했습니다 (HTTP '+res.status+')');
        }
        var cd=res.headers.get('Content-Disposition')||'',m=/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
        return res.blob().then(function(b){return {blob:b,name:m?decodeURIComponent(m[1]):null};});
      });
    }
    return p.then(function(r){saveBlob(r.blob,r.name||fallbackName||(kind==='mcp'?'agent.json':'agent.zip'));});
  },
  downloadUrl:function(id,kind){return (CFG.useMock?'http://localhost:8080':(CFG.baseUrl||location.origin))+'/api/agents/'+encodeURIComponent(id)+(kind==='mcp'?'/mcp-package':'/download');}
};
function sid(x){return String(x);}
})();
