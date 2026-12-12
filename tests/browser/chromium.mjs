// Adapted from the Air Hockey project (tests/chromium.mjs, MIT License,
// Copyright (c) 2026 Peter Marreck), by the same author.

// A headless Chromium driven over its DevTools pipe (file descriptors 3 and 4).
// `wrapper` is a command prefix to run it under, such as a network namespace;
// the wrapper must pass those descriptors through to Chromium.
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const FLAGS=['--headless=new','--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader',
  '--remote-debugging-pipe','--no-first-run','--disable-background-timer-throttling','--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows'];

// Polls `read` until `accept` takes its value, for at most `ms`.
export async function until(read,accept,name,ms=25000) {
  const end=Date.now()+ms;
  let found;
  while(Date.now()<end) {
    found=await read();
    if(accept(found))return found;
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw new Error(name+' did not become ready. Last value: '+JSON.stringify(found));
}

export async function launchChromium({executable=process.env.CHROMIUM,flags=[],wrapper=[],stdin='ignore'}={}) {
  const home=await mkdtemp(join(tmpdir(),'wasmac-browser-'));
  const [command,...prefix]=[...wrapper,executable];
  const child=spawn(command,[...prefix,...FLAGS,...flags,'--user-data-dir='+home,'about:blank'],
    {stdio:[stdin,'ignore','pipe','pipe','pipe']});
  const exited=once(child,'exit');
  let stderr='';
  child.stderr.setEncoding('utf8').on('data',part=>{stderr=(stderr+part).slice(-6000);});
  const errors=[];
  let chunks='', sequence=0;
  const pending=new Map();
  const listeners=new Set();  // {method,sessionId,handler}: events a page asked to hear
  function failPending(error){
    for(const waiter of pending.values()){clearTimeout(waiter.timeout);waiter.reject(new Error(error.message+'\n'+stderr));}
    pending.clear();
  }
  for (const stream of [child.stdio[3],child.stdio[4]]) stream.on('error',error=>failPending(error));
  child.once('exit',(code,signal)=>failPending(new Error('Chromium exited '+(signal??code))));
  child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data',chunk=>{
    chunks+=chunk;
    for(let index; (index=chunks.indexOf('\0'))!==-1;){
      const message=JSON.parse(chunks.slice(0,index));
      chunks=chunks.slice(index+1);
      const waiter=pending.get(message.id);
      if (waiter) {
        pending.delete(message.id);
        clearTimeout(waiter.timeout);
        if (message.error) waiter.reject(new Error(message.error.message));
        else waiter.resolve(message.result);
      }
      if (message.method==='Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.exception?.description);
      for(const l of listeners) if(l.method===message.method&&l.sessionId===message.sessionId) l.handler(message.params);
    }
  });
  function send(method,params={},sessionId) {
    return new Promise((resolve,reject)=>{
      const id=++sequence;
      const timeout=setTimeout(()=>{pending.delete(id);reject(new Error('Chromium did not answer '+method));},20000);
      pending.set(id,{resolve,reject,timeout});
      child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
    });
  }
  // A page with touch, phone-sized unless `screen` says otherwise, running
  // `script` before each document. A `separate` page has a browser context
  // of its own, with its own storage and service worker, as another device.
  // `touch: false` makes it a desktop browser's: a mouse, no touch screen.
  async function page(script='',{width=390,height=844,mobile=true,separate=false,touch=true}={}) {
    const {browserContextId}=separate ? await send('Target.createBrowserContext') : {};
    const {targetId}=await send('Target.createTarget',{url:'about:blank',...(browserContextId?{browserContextId}:{})});
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const cdp=(method,params)=>send(method,params,sessionId);
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await cdp('Network.enable');
    await cdp('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile});
    if (touch) await cdp('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    if (script) await cdp('Page.addScriptToEvaluateOnNewDocument',{source:script});
    const evaluate=async expression=>{
      const reply=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
      if(reply.exceptionDetails)throw new Error(reply.exceptionDetails.exception?.description??reply.exceptionDetails.text);
      return reply.result.value;
    };
    const wait=(expression,name,ms)=>until(()=>evaluate(expression),Boolean,name,ms);
    // Calls `handler` with each event `method` this page sends; returns a
    // function that stops it.
    const on=(method,handler)=>{
      const l={method,sessionId,handler};
      listeners.add(l);
      return ()=>listeners.delete(l);
    };
    return {cdp,evaluate,wait,on,navigate:href=>cdp('Page.navigate',{url:href})};
  }
  async function close() {
    await send('Browser.close').catch(()=>{});
    await exited;
    await rm(home,{recursive:true,force:true});
  }
  return {child,errors,send,page,close};
}
