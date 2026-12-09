const META_NAME='game-arena-tiktok-pixel-id';
const META_DEBUG='game-arena-tiktok-pixel-debug';
const META_TEST_EVENT='game-arena-tiktok-test-event-code';
const SCRIPT_ID='game-arena-tiktok-pixel';
const DEFAULT_PIXEL_ID='DBU5QTJC77UCDH70PUBG';

function queryParam(name){
  try{return new URL(window.location.href).searchParams.get(name)?.trim()||'';}catch{return '';}
}
function metaContent(name){
  try{return document.querySelector(`meta[name="${name}"]`)?.getAttribute('content')?.trim()||'';}catch{return '';}
}

/** Events Manager Test Events code (TEST…) — browser Pixel + Test Events panel. */
export function tiktokTestEventCode(){
  const value=queryParam('tt_test_event_code')||queryParam('test_event_code')||metaContent(META_TEST_EVENT)||String(window.GAME_ARENA_CONFIG?.tiktokTestEventCode||'').trim();
  return /^TEST[A-Z0-9]{2,64}$/i.test(value)?value.toUpperCase():null;
}

/** Pixel Helper / Events Manager debug — URL `tt_debug=1` or runtime meta/config. */
export function isTikTokPixelDebugEnabled(){
  const fromQuery=queryParam('tt_debug').toLowerCase();
  if(fromQuery==='1'||fromQuery==='true'||fromQuery==='yes')return true;
  const fromMeta=metaContent(META_DEBUG).toLowerCase();
  if(fromMeta==='1'||fromMeta==='true')return true;
  const fromConfig=String(window.GAME_ARENA_CONFIG?.tiktokPixelDebug||'').trim().toLowerCase();
  return fromConfig==='1'||fromConfig==='true';
}

function resolvePixelId(){
  try{
    const meta=document.querySelector(`meta[name="${META_NAME}"]`)?.getAttribute('content')||'';
    const fromConfig=String(window.GAME_ARENA_CONFIG?.tiktokPixelId||'').trim();
    const fromEnv=String(window.GAME_ARENA_CONFIG?.TIKTOK_PIXEL_ID||'').trim();
    const id=(meta||fromConfig||fromEnv||DEFAULT_PIXEL_ID).trim();
    return /^[A-Z0-9]{10,}$/i.test(id)?id:'';
  }catch{return '';}
}

function ensureTtq(){
  const id=resolvePixelId();
  if(!id)return null;
  if(typeof window.ttq?.track==='function'&&window.__GAME_ARENA_TIKTOK_PIXEL_ID===id)return window.ttq;
  window.TiktokAnalyticsObject='ttq';
  const ttq=window.ttq=window.ttq||[];
  if(!ttq.loaded){
    ttq.methods=['page','track','identify','instances','debug','on','off','once','ready','alias','group','enableCookie','disableCookie','holdConsent','revokeConsent','grantConsent'];
    ttq.setAndDefer=function(target,method){target[method]=function(){target.push([method].concat(Array.prototype.slice.call(arguments,0)));};};
    for(const method of ttq.methods)ttq.setAndDefer(ttq,method);
    ttq.instance=function(name){
      const instance=ttq._i[name]||[];
      ttq._i[name]=instance;
      for(const method of ttq.methods)ttq.setAndDefer(instance,method);
      return instance;
    };
    ttq.load=function(pixelId,options){
      const url='https://analytics.tiktok.com/i18n/pixel/events.js';
      ttq._i=ttq._i||{};
      ttq._i[pixelId]=[];
      ttq._i[pixelId]._u=url;
      ttq._t=ttq._t||{};
      ttq._t[pixelId]=+new Date();
      ttq._o=ttq._o||{};
      ttq._o[pixelId]=options||{};
      if(!document.getElementById(SCRIPT_ID)){
        const script=document.createElement('script');
        script.id=SCRIPT_ID;
        script.async=true;
        script.src=`${url}?sdkid=${encodeURIComponent(pixelId)}&lib=ttq`;
        document.head.append(script);
      }
    };
    ttq.loaded=true;
  }
  if(window.__GAME_ARENA_TIKTOK_PIXEL_ID!==id){
    const testEventCode=tiktokTestEventCode();
    ttq.load(id,testEventCode?{test_event_code:testEventCode}:{});
    window.__GAME_ARENA_TIKTOK_PIXEL_ID=id;
    window.__GAME_ARENA_TIKTOK_PAGED=false;
    if(isTikTokPixelDebugEnabled()){
      try{ttq.debug?.(true);}catch{/* ignore */}
    }
  }
  // Fresh document after JazzCash's cross-site return has no prior ttq.page().
  // TikTok drops track() (including Subscribe) until the base page call runs.
  if(!window.__GAME_ARENA_TIKTOK_PAGED){
    ttq.page();
    window.__GAME_ARENA_TIKTOK_PAGED=true;
  }
  return ttq;
}

export function logTikTokEvent(eventName,params={},options={}){
  try{
    const ttq=ensureTtq();
    if(!ttq)return;
    if(eventName==='PageView'){
      ttq.page();
      return;
    }
    const cleaned={};
    for(const [key,value] of Object.entries(params||{})){
      if(value!==undefined&&value!==null&&value!=='')cleaned[key]=value;
    }
    const eventOptions={};
    if(options.event_id)eventOptions.event_id=String(options.event_id);
    if(Object.keys(eventOptions).length)ttq.track(eventName,cleaned,eventOptions);
    else ttq.track(eventName,cleaned);
  }catch{/* analytics must never break checkout */}
}

export function tiktokPixelId(){return resolvePixelId();}

/**
 * Opt-in Events Manager activation for Subscribe (debug / Test Events only).
 * Requires tt_activate_subscribe=1 plus tt_debug=1 and/or a TEST… test event code.
 * Does not replace a real paid Subscribe.
 */
export function activateTikTokSubscribeForEventsManager(params={}){
  try{
    const activate=queryParam('tt_activate_subscribe').toLowerCase();
    if(activate!=='1'&&activate!=='true'&&activate!=='yes')return false;
    if(!isTikTokPixelDebugEnabled()&&!tiktokTestEventCode())return false;
    const eventId=`activate-subscribe-${Date.now()}`;
    logTikTokEvent('Subscribe',{
      contents:params.contents,
      content_type:'product',
      value:typeof params.value==='number'?params.value:990,
      currency:params.currency||'PKR',
      traffic_source:params.traffic_source||'tiktok',
      landing:params.landing||'landing1',
      activation:true
    },{event_id:eventId});
    return true;
  }catch{return false;}
}
