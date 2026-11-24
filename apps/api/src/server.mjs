import {createServer} from 'node:http';
import {loadConfig} from './config.mjs';
import {createApp} from './app.mjs';
import {createMvpApp} from './mvp-app.mjs';
import {createAdminSessionApp} from './admin-session-app.mjs';
import {createCampaignApp} from './campaign-app.mjs';
import {CampaignDailyDelivery,DailyDeliveryRepository} from './services/campaign-daily-delivery.mjs';
import {CampaignAnalytics,MemoryCampaignRepository,PostgresCampaignRepository} from './services/campaign-analytics.mjs';
import {createSupplementalApp} from './admin-app.mjs';
import {createPostgresReportApp} from './postgres-report-app.mjs';
import {createPaymentServiceApp} from './payment-service-app.mjs';
import {loadPaymentServiceSettings} from './adapters/payment-service-client.mjs';
import {MemoryStore} from './adapters/memory-store.mjs';
import {assertNormalizedPostgresRuntime} from './lib/persistence-readiness.mjs';
import {JazzCashAdapter} from './adapters/jazzcash.mjs';
import {JazzCashOrchestratorAdapter} from './adapters/jazzcash-orchestrator.mjs';
import {createJazzCashRecurringApp} from './jazzcash-recurring-app.mjs';
import {SupportDelivery} from './adapters/support-delivery.mjs';
import {BrevoOtpProvider,DisabledOtpProvider,HttpOtpProvider,MockOtpProvider,OtpDeliveryRouter,SyntheticQaOtpProvider} from './adapters/otp-delivery.mjs';
import {PaymentService} from './services/payments.mjs';
import {RewardPolicy} from './services/reward-policy.mjs';
import {processAccountRetention} from './services/account-retention.mjs';
import {hashPassword} from './lib/security.mjs';
import {applyCatalogueTier} from './lib/catalogue-tier-policy.mjs';
import {applyPortfolioDelivery,DEFAULT_PORTFOLIO_ORIGIN} from './lib/catalogue-delivery.mjs';

const config=loadConfig();
let store;
if(config.databaseUrl){
  const {PostgresStore}=await import('./adapters/postgres-store.mjs');
  store=await PostgresStore.connect({connectionString:config.databaseUrl,ssl:config.databaseSsl,ca:config.databaseCa});
  assertNormalizedPostgresRuntime(store,{required:config.nodeEnv==='production'});
}else{
  if(config.requireDatabase)throw new Error('DATABASE_URL is required in production.');
  store=new MemoryStore();
}

const tierSync=applyCatalogueTier(store.games);
// Always rewrite controlled /games/... portfolio entrypoints to the cross-origin
// Codistan bundle so Construct workers can run under a safe cross-origin sandbox.
const deliverySync=applyPortfolioDelivery(store.games,{
  origin:process.env.GAME_ARENA_PORTFOLIO_ORIGIN||DEFAULT_PORTFOLIO_ORIGIN,
  enabled:process.env.GAME_ARENA_PORTFOLIO_DELIVERY!=='0'
});
if(tierSync.updated||deliverySync.updated){
  try{
    if(store.commit){
      const commit=()=>store.commit();
      if(store.runExclusive)await store.runExclusive(commit);else await commit();
    }
    if(tierSync.updated)console.log(JSON.stringify({level:'info',message:'Catalogue free/premium tiers applied',updated:tierSync.updated,freeSlots:tierSync.free}));
    if(deliverySync.updated)console.log(JSON.stringify({level:'info',message:'Catalogue portfolio delivery URLs applied',updated:deliverySync.updated,origin:deliverySync.origin}));
  }catch(error){
    console.error(JSON.stringify({level:'error',message:'Catalogue tier/delivery sync failed',error:error.message}));
  }
}

if(!config.allowExternalGames){
  for(const game of store.games){
    if(game.version==='external'||!game.version){game.status='paused';game.rolloutPercentage=0;}
  }
}

const syntheticQaProviders=config.allowDebugOtp?[new SyntheticQaOtpProvider({enabled:true})]:[];
// When ALLOW_DEBUG_OTP is enabled (staging/local QA), keep a mock delivery fallback so
// Demo OTP 123456 still works if Brevo/HTTP SMS/email is missing or rejects.
const debugMockFallback=config.allowDebugOtp?[new MockOtpProvider('mock-debug')]:[];
const providers=config.otpProviderMode==='mock'
  ?[new MockOtpProvider()]
  :config.otpProviderMode==='brevo'
    ?[...syntheticQaProviders,new BrevoOtpProvider({apiKey:config.brevoApiKey,senderEmail:config.brevoSenderEmail,senderName:config.brevoSenderName,smsSender:config.brevoSmsSender}),...debugMockFallback]
    :config.otpProviderMode==='http'
      ?[
        ...syntheticQaProviders,
        new HttpOtpProvider({name:config.otpPrimaryName,endpoint:config.otpPrimaryEndpoint,apiKey:config.otpPrimaryApiKey}),
        new HttpOtpProvider({name:config.otpSecondaryName,endpoint:config.otpSecondaryEndpoint,apiKey:config.otpSecondaryApiKey}),
        ...debugMockFallback
      ]
      :[...debugMockFallback.length?debugMockFallback:[new DisabledOtpProvider()]];
const otpDelivery=new OtpDeliveryRouter({providers,audit:store.audit,metrics:store.metrics});
const campaignAnalytics=new CampaignAnalytics({config,repository:store.pool?new PostgresCampaignRepository(store.pool):new MemoryCampaignRepository({store})});
const campaignDelivery=new CampaignDailyDelivery({config,analytics:campaignAnalytics,repository:store.pool?new DailyDeliveryRepository(store.pool):null});
const campaignApp=createCampaignApp({config,store,analytics:campaignAnalytics,delivery:campaignDelivery});
const runDailyReport=()=>campaignDelivery.tick().catch(()=>console.error(JSON.stringify({level:'error',message:'Campaign daily report job failed'})));
const campaignReportTimer=setInterval(runDailyReport,60000);campaignReportTimer.unref();
const jazzcash=new JazzCashAdapter(config);
const jazzCashOrchestrator=['orchestrator','mock'].includes(config.jazzcashMode)?new JazzCashOrchestratorAdapter(config):null;
const jazzCashRecurring=jazzCashOrchestrator?createJazzCashRecurringApp({config,store,orchestrator:jazzCashOrchestrator,campaignAnalytics}):null;
const payments=new PaymentService({store,provider:jazzcash});
const rewardPolicy=new RewardPolicy({config,store});
const supportDelivery=new SupportDelivery({mode:config.supportMode,endpoint:config.supportEndpoint,secret:config.supportSecret});
const primary=createApp({config,store,jazzcash,otpDelivery,payments,rewardPolicy,campaignAnalytics});
const mvp=createMvpApp({config,store,payments,supportDelivery});
const paymentServiceSettings=loadPaymentServiceSettings({publicOrigin:config.publicOrigin});
const digispherePreferred=paymentServiceSettings.mode==='external';
const paymentService=createPaymentServiceApp({config,store,settings:paymentServiceSettings,campaignAnalytics});
const supplemental=createSupplementalApp({config,store});
const adminSessionApp=createAdminSessionApp({config,store});
const postgresReports=createPostgresReportApp({config,pool:store.pool});

function durableResponse(res){
  res.persistencePromise=Promise.resolve();
  if(!store.commit)return;
  const originalWriteHead=res.writeHead.bind(res);
  const originalEnd=res.end.bind(res);
  const chunks=[];
  let ending=false;
  res.writeHead=(statusCode,statusMessage,headers)=>{
    res.statusCode=statusCode;
    if(typeof statusMessage==='object'&&statusMessage)headers=statusMessage;
    if(headers)for(const [name,value] of Object.entries(headers))res.setHeader(name,value);
    return res;
  };
  res.write=(chunk,encoding,callback)=>{
    if(chunk!==undefined&&chunk!==null)chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk,typeof encoding==='string'?encoding:undefined));
    if(typeof encoding==='function')encoding();else callback?.();
    return true;
  };
  res.end=(chunk,encoding,callback)=>{
    if(ending)return res;
    ending=true;
    if(chunk!==undefined&&chunk!==null)chunks.push(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk,typeof encoding==='string'?encoding:undefined));
    const done=typeof encoding==='function'?encoding:callback;
    res.persistencePromise=store.commit().then(()=>{
      originalWriteHead(res.statusCode);
      originalEnd(chunks.length?Buffer.concat(chunks):undefined,done);
    }).catch(error=>{
      console.error(JSON.stringify({level:'error',message:'PostgreSQL commit before response failed',error:error.message,code:error.code}));
      for(const name of res.getHeaderNames())res.removeHeader(name);
      const conflict=error.code==='persistence_conflict'||error.code==='23505';
      originalWriteHead(conflict?409:503,{'content-type':'application/json','cache-control':'no-store'});
      originalEnd(JSON.stringify({error:{code:conflict?'persistence_conflict':'persistence_unavailable',message:conflict?'The record changed concurrently. Retry the request.':'The request could not be committed. Please retry.'}}),done);
    });
    return res;
  };
}

async function dispatch(req,res){
  await store.refresh?.();
  durableResponse(res);
  try{
    if(await adminSessionApp(req,res)!==false)return;
    if(await campaignApp(req,res)!==false)return;
    if(postgresReports&&await postgresReports(req,res)!==false)return;
    if(await supplemental(req,res)!==false)return;
    // Digisphere owns billing + JazzCash merchant callback bridge when PAYMENT_SERVICE_MODE=external
    // (or PREMIUM_PREFERRED_CHECKOUT=digisphere). DIY orchestrator stays first otherwise.
    if(digispherePreferred){
      if(await paymentService(req,res)!==false)return;
      if(jazzCashRecurring&&await jazzCashRecurring(req,res)!==false)return;
    }else{
      if(jazzCashRecurring&&await jazzCashRecurring(req,res)!==false)return;
      if(await paymentService(req,res)!==false)return;
    }
    if(await mvp(req,res)!==false)return;
    await primary(req,res);
  }catch(error){
    console.error(JSON.stringify({level:'error',message:'Unhandled request error',error:error.message}));
    if(!res.headersSent){
      res.writeHead(error.status||500,{'content-type':'application/json'});
      res.end(JSON.stringify({error:{code:error.code||'internal_error',message:error.status?error.message:'Unexpected server error.'}}));
    }
  }finally{
    await res.persistencePromise;
  }
}

const server=createServer(async(req,res)=>{
  try{
    if(store.runExclusive)await store.runExclusive(()=>dispatch(req,res));
    else await dispatch(req,res);
  }catch(error){
    console.error(JSON.stringify({level:'error',message:'Request repository refresh failed',error:error.message}));
    if(!res.headersSent){
      res.writeHead(503,{'content-type':'application/json','cache-control':'no-store'});
      res.end(JSON.stringify({error:{code:'persistence_unavailable',message:'The database state could not be refreshed. Please retry.'}}));
    }
  }
});

const retention=async()=>{
  const execute=async()=>{
    await store.refresh?.();
    const result=processAccountRetention(store,{retentionDays:config.retentionDays,legalHoldUserIds:config.legalHoldUserIds});
    if(result.processed)await store.commit?.();
  };
  try{
    if(store.runExclusive)await store.runExclusive(execute);else await execute();
  }catch(error){
    console.error(JSON.stringify({level:'error',message:'Account retention processing failed',error:error.message}));
  }
};
const retentionTimer=setInterval(retention,3600000);
retentionTimer.unref();
await retention();

// Local/dev QA only — never rewrite every staging account password on each container boot.
if(config.nodeEnv==='development'||config.nodeEnv==='test'){
  try{
    const passwordHash=await hashPassword('Abc@123');
    const now=new Date().toISOString();
    let updated=0;
    for(const user of store.users.values()){
      user.passwordHash=passwordHash;
      user.updatedAt=now;
      store.users.set(user.id,user);
      updated+=1;
    }
    if(updated&&store.commit){
      const commit=()=>store.commit();
      if(store.runExclusive)await store.runExclusive(commit);else await commit();
    }
    console.log(JSON.stringify({level:'info',message:'Account password backfill complete',updated}));
  }catch(error){
    console.error(JSON.stringify({level:'error',message:'Account password backfill failed',error:error.message}));
  }
}

server.requestTimeout=15000;
server.headersTimeout=16000;
server.keepAliveTimeout=5000;
server.maxRequestsPerSocket=1000;
server.listen(config.port,'0.0.0.0',()=>console.log(JSON.stringify({
  level:'info',message:'Game Arena API listening',port:config.port,mode:config.nodeEnv,
  database:config.databaseUrl?'postgres':'memory',persistenceModel:store.persistenceModel||'memory',
  reports:postgresReports?'postgresql-indexed':'memory',payments:config.jazzcashMode,paymentService:paymentServiceSettings.mode,preferredCheckout:paymentServiceSettings.preferredCheckout,otp:config.otpProviderMode,
  support:config.supportMode,externalGames:config.allowExternalGames
})));

for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{
  clearInterval(retentionTimer);clearInterval(campaignReportTimer);
  server.close(async()=>{await store.close?.();process.exit(0);});
});
