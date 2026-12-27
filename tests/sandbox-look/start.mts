import { mkdtempSync, mkdirSync, readFileSync, readdirSync, openSync, closeSync, writeFileSync } from "node:fs"; import { join } from "node:path"; import { spawn } from "node:child_process";
const S=process.env.LOOK_TMP!; process.env.ZHINU_CONFIG_DIR=mkdtempSync(S+"/vc-"); process.env.ZHINU_CACHE_DIR=mkdtempSync(S+"/va-");
const box=await import(process.cwd()+"/packages/server/src/sim/box.ts"); await box.boxState(true);
const tally=new Map<string,number>(); let longest=0, rounds=0;
for(let k=0;k<25;k++){ const d=mkdtempSync(S+"/vr-"); mkdirSync(d+"/run"); mkdirSync(d+"/tmp"); writeFileSync(d+"/run/t.py","import time\ntime.sleep(0.25)\n");
 const [c,a]=box.boxCommand(["/bin/sh","-c","exec python3 -I t.py"],[],d); const p=spawn(c,a,{stdio:"ignore"}); const t0=performance.now(); let done=false; p.on("exit",()=>done=true); let from:number|undefined;
 while(performance.now()-t0<230){ const todo=[p.pid!], own=new Set(todo); let refused=false;
  for(let q=todo.pop();q!==undefined;q=todo.pop()){ try{ const ch=readFileSync(`/proc/${q}/task/${q}/children`,"utf8").split(" ").filter(Boolean).map(Number); todo.push(...ch); if(q===p.pid)ch.forEach(x=>own.add(x));
    try{ closeSync(openSync(`/proc/${q}/maps`,"r")); readdirSync(`/proc/${q}/fd`);}catch(e:any){ if(/EACCES|EPERM/.test(e.code)){ const st=readFileSync(`/proc/${q}/status`,"utf8"); if(/^VmSize/m.test(st)){ const cmd=readFileSync(`/proc/${q}/cmdline`,"latin1").split("\0")[0]; const key=`${own.has(q)?"own":"INSIDE"} ${cmd} ${/State:\s+(\S+)/.exec(st)![1]} caps ${/CapEff:\s+(\S+)/.exec(st)![1]}`; tally.set(key,(tally.get(key)??0)+1); if(!own.has(q))refused=true; } } } }catch{} }
  const now=performance.now()-t0; if(refused){from??=now; longest=Math.max(longest,now-from)} else from=undefined; }
 rounds++; await new Promise(r=>setTimeout(r,120)); }
console.log([...tally].map(([k,n])=>n+"x "+k).join("\n"),"\nlongest refusal of one inside:",longest.toFixed(1),"ms in",rounds,"starts"); process.exit(0)
