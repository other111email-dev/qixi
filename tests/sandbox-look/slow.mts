import { mkdtempSync, writeFileSync } from "node:fs"; import { join } from "node:path";
const S=process.env.LOOK_TMP!; process.env.ZHINU_CONFIG_DIR=mkdtempSync(S+"/vc-"); process.env.ZHINU_CACHE_DIR=mkdtempSync(S+"/va-");
const t0=Date.now(), seen=new Map<string,number>(); (globalThis as any).LOG=(...a:any[])=>{const k=a.map(x=>typeof x==="number"?"#":String(x)).join(" ").replace(/\d{4,}/g,"N"); if(!seen.has(k))console.log(Date.now()-t0,...a); seen.set(k,(seen.get(k)??0)+1)};
const box=await import(process.cwd()+"/packages/server/src/sim/"+(process.argv[3]??"box-dbg.ts")); await box.boxState(true); const N=Number(process.argv[2]??6), sec=Number(process.argv[4]??2);
const one=async()=>{const dir=mkdtempSync(S+"/vr-"); writeFileSync(join(dir,"t.py"),`import threading,time
e = time.time() + ${sec}
while time.time() < e:
    t = [threading.Thread(target=time.sleep, args=(0.002,)) for _ in range(4)]
    [x.start() for x in t]; [x.join() for x in t]
`); const t=Date.now(); try{await box.startNgspice({argv:["/bin/sh","-c","exec python3 -I t.py"],own:[],timeoutMs:30000,dir,models:[],job:{}});return "ok"}catch(e:any){return e.message.slice(27,110)+" after "+(Date.now()-t)}};
for(let k=0;k<Number(process.argv[5]??3);k++){const o=await Promise.all(Array.from({length:N},one)); const b=o.filter(x=>x!=="ok"); console.log(`round ${k}: ${N-b.length} ok`,b.slice(0,3).join(" | "))}
console.log([...seen].map(([k,n])=>n+"x "+k.slice(0,150)).join("\n")); process.exit(0)
