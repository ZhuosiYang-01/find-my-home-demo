/** Public Supabase transport. Only anonymous user sessions are stored in the browser. */
const isObject=value=>value&&typeof value==='object'&&!Array.isArray(value);
const cancelled=()=>new DOMException('The request was cancelled.','AbortError');
const friendlyErrors={
  worker_offline:'The website-checking worker is offline. Start the local worker, then try Apply again.',
  user_hourly_limit:'You have reached the hourly check limit. Please try again later.',
  global_daily_limit:'The website has reached its daily check limit. Please try again tomorrow.',
  queue_full:'The website-checking queue is full. Wait for an active check to finish, then try again.'
};

function errorMessage(body,fallback){
  const raw=[body?.message,body?.error_description,body?.msg,body?.detail,body?.error]
    .find(value=>typeof value==='string'&&value.trim())||fallback;
  const known=Object.keys(friendlyErrors).find(key=>raw.includes(key));
  return known?friendlyErrors[known]:raw;
}

function defaultStorage(){
  try{return globalThis.localStorage;}catch{return null;}
}

function sleep(signal,delay=3000){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(cancelled());return;}
    const abort=()=>{clearTimeout(timer);reject(cancelled());};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},delay);
    signal?.addEventListener('abort',abort,{once:true});
  });
}

function readPayload(options){
  if(options.body===undefined)return {};
  let value;
  try{value=typeof options.body==='string'?JSON.parse(options.body):options.body;}
  catch{throw new Error('The task payload is not valid JSON.');}
  if(!isObject(value))throw new Error('The task payload must be an object.');
  return value;
}

function publicKey(key){
  if(!key||key.startsWith('sb_secret_'))return false;
  try{
    const payload=key.split('.')[1];
    if(payload&&JSON.parse(atob(payload.replaceAll('-','+').replaceAll('_','/'))).role==='service_role')return false;
  }catch{}
  return true;
}

export function createSupabaseTransport(config,{fetchImpl=fetch,storage=defaultStorage()}={}){
  let url;
  try{url=new URL(config.supabaseUrl);}catch{throw new Error('The Supabase project URL is invalid.');}
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if((url.protocol!=='https:'&&!(local&&url.protocol==='http:'))||url.username||url.password||url.search||url.hash||url.pathname!=='/')throw new Error('Use the HTTPS Supabase project URL without a path.');
  const key=String(config.supabasePublishableKey||'').trim();
  if(!publicKey(key))throw new Error('A Supabase publishable key is required. Never put a secret or service-role key in the website.');
  const base=url.origin;
  const storageKey='find-my-home.supabase.session:'+base;
  let session=null,authPending=null;
  const validSession=value=>isObject(value)&&typeof value.access_token==='string'&&value.access_token
    &&typeof value.refresh_token==='string'&&value.refresh_token&&Number.isFinite(value.expires_at);
  try{
    const saved=JSON.parse(storage?.getItem(storageKey)||'null');
    if(validSession(saved))session=saved;
  }catch{}

  function storeSession(value){
    const expiresAt=Number.isFinite(value?.expires_at)?value.expires_at:
      Number.isFinite(value?.expires_in)?Date.now()/1000+value.expires_in:null;
    const next={access_token:value?.access_token,refresh_token:value?.refresh_token,expires_at:expiresAt};
    if(!validSession(next))throw new Error('Supabase did not return a usable anonymous session.');
    session=next;
    try{storage?.setItem(storageKey,JSON.stringify(next));}catch{}
    return session;
  }

  async function wire(path,{authenticated=true,retryAuth=true,...options}={}){
    if(options.signal?.aborted)throw cancelled();
    const token=authenticated?(await ensureSession()).access_token:null;
    const headers=new Headers(options.headers||{});
    headers.set('apikey',key);
    if(token)headers.set('Authorization','Bearer '+token);
    if(options.body!==undefined)headers.set('Content-Type','application/json');
    let response;
    try{response=await fetchImpl(base+path,{...options,headers});}
    catch(error){
      if(error?.name==='AbortError'||error?.name==='TimeoutError')throw error;
      throw new Error('The task queue could not be reached. Check your connection and try again.');
    }
    let body=null;
    if(response.status!==204){
      try{body=await response.json();}
      catch{throw new Error('The task queue returned an invalid response.');}
    }
    if(response.status===401&&authenticated&&retryAuth){
      await ensureSession(true,token);
      return wire(path,{...options,headers,retryAuth:false});
    }
    if(!response.ok){
      const error=new Error(errorMessage(body,'The task queue request failed.'));
      error.status=response.status;
      error.code=body?.code;
      throw error;
    }
    return body;
  }

  async function ensureSession(force=false,rejectedToken=null){
    if(force&&rejectedToken&&session?.access_token!==rejectedToken)return session;
    if(!force&&session?.expires_at>Date.now()/1000+60)return session;
    if(authPending)return authPending;
    authPending=(async()=>{
      if(session){
        try{
          const result=await wire('/auth/v1/token?grant_type=refresh_token',{
            authenticated:false,method:'POST',body:JSON.stringify({refresh_token:session.refresh_token})
          });
          return storeSession(result);
        }catch(error){
          if(error.status===400||error.status===401)throw new Error('Your anonymous queue session could not be renewed. Keep this browser session and check the Supabase authentication setup.');
          throw error;
        }
      }
      const result=await wire('/auth/v1/signup',{authenticated:false,method:'POST',body:'{}'});
      return storeSession(result);
    })();
    try{return await authPending;}finally{authPending=null;}
  }

  async function submit(kind,payload,signal){
    const response=await wire('/rest/v1/rpc/submit_fmh_job',{
      method:'POST',body:JSON.stringify({p_kind:kind,p_payload:payload}),signal
    });
    const created=Array.isArray(response)?response[0]:response;
    if(!isObject(created)||typeof created.id!=='string'||!created.id)throw new Error('The queue did not return a trackable task.');
    return {id:created.id,token:'supabase-session',status:created.status||'queued'};
  }

  async function getJob(id,signal){
    const response=await wire('/rest/v1/rpc/get_fmh_job',{
      method:'POST',body:JSON.stringify({p_job_id:id}),signal
    });
    const row=Array.isArray(response)?response.length===1?response[0]:null:response;
    if(!isObject(row)||row.id!==id)throw new Error('This task is not available in the current anonymous session.');
    const document=isObject(row.document)?row.document:{};
    return {...document,id:row.id,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,
      ...(row.error?{error:errorMessage(isObject(row.error)?row.error:{error:row.error},'The worker could not finish this task.')}:{})};
  }

  async function cancelJob(id,signal){
    return wire('/rest/v1/rpc/cancel_fmh_job',{
      method:'POST',body:JSON.stringify({p_job_id:id}),signal
    });
  }

  async function queuedResult(kind,payload,signal,onProgress){
    const created=await submit(kind,payload,signal);
    try{
      for(;;){
        if(signal?.aborted)throw cancelled();
        const job=await getJob(created.id,signal);
        if(typeof onProgress==='function')onProgress(job.progress||{stage:job.status});
        if(job.status==='completed')return job;
        if(job.status==='failed')throw new Error(typeof job.error==='string'?job.error:'The worker could not finish this task.');
        if(job.status==='cancelled')throw cancelled();
        await sleep(signal,job.status==='queued'?3000:4000);
      }
    }catch(error){
      await cancelJob(created.id,AbortSignal.timeout(10000)).catch(()=>{});
      throw error;
    }
  }

  async function workerStatus(signal){
    return wire('/rest/v1/rpc/fmh_worker_status',{authenticated:false,method:'POST',body:'{}',signal});
  }

  async function apiJSON(path,options={}){
    const method=String(options.method||'GET').toUpperCase();
    if(path==='/api/worker-status'&&method==='GET')return workerStatus(options.signal);
    if(path==='/api/verification-jobs'&&method==='POST')return submit('verification',readPayload(options),options.signal);
    const jobPath=path.match(/^\/api\/verification-jobs\/([a-zA-Z0-9-]+)(\/cancel)?$/);
    if(jobPath){
      if(jobPath[2]&&method==='POST')return cancelJob(jobPath[1],options.signal);
      if(!jobPath[2]&&method==='GET')return getJob(jobPath[1],options.signal);
    }
    if(path==='/api/chat'&&method==='POST')return queuedResult('chat',readPayload(options),options.signal,options.onProgress);
    if(path==='/api/commute'&&method==='POST')return queuedResult('commute',readPayload(options),options.signal,options.onProgress);
    throw new Error('This API action is not supported by the task queue.');
  }
  return {apiJSON,workerStatus};
}
