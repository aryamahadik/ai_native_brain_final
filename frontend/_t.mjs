import fs from "node:fs";
const env = Object.fromEntries(fs.readFileSync("/Users/aryamahadik/Documents/final_ai_brain/.env","utf8")
  .split("\n").map(l=>l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)).filter(Boolean)
  .map(m=>[m[1],m[2].replace(/^["']|["']$/g,"")]));
const key = process.env.DEEPINFRA_API_KEY || env.DEEPINFRA_API_KEY;
if (!key) { console.log("no key"); process.exit(0); }
const body = {
  model: "deepseek-ai/DeepSeek-V4-Flash-0731", stream: true, reasoning_effort: "low", max_tokens: 700,
  messages: [{ role: "user", content: "Call render_html with a complete minimal HTML page containing an <h1>Hi</h1> and about 30 lines of CSS. Use the tool." }],
  tools: [{ type: "function", function: { name: "render_html", description: "Render an HTML doc",
    parameters: { type: "object", properties: { title: {type:"string"}, html: {type:"string"} }, required: ["title","html"] } } }],
  tool_choice: "auto",
};
const t0 = Date.now();
const ac = new AbortController(); setTimeout(()=>ac.abort(), 170000);
const r = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
  method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
  body: JSON.stringify(body), signal: ac.signal });
console.log("status", r.status, "| headers arrived @", Date.now()-t0, "ms");
if (!r.ok) { console.log((await r.text()).slice(0,500)); process.exit(0); }
let last = Date.now(), n=0, argChunks=0, argChars=0, maxGap=0, reasoningChunks=0, gaps=[];
const dec = new TextDecoder(); let buf="";
for await (const c of r.body) {
  const gap = Date.now()-last; last = Date.now(); n++; gaps.push(gap); if (gap>maxGap) maxGap=gap;
  buf += dec.decode(c,{stream:true});
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0,i).trim(); buf = buf.slice(i+1);
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    try { const d = JSON.parse(line.slice(6)).choices?.[0]?.delta ?? {};
      if (d.reasoning_content) reasoningChunks++;
      const a = d.tool_calls?.[0]?.function?.arguments;
      if (typeof a === "string" && a.length) { argChunks++; argChars += a.length; }
    } catch {}
  }
}
console.log(`socket chunks=${n} | reasoning deltas=${reasoningChunks}`);
console.log(`tool-argument deltas=${argChunks} | total arg chars=${argChars}`);
console.log(`=> tool args ${argChunks > 3 ? "STREAM INCREMENTALLY" : "ARRIVE IN ONE/FEW CHUNKS (BUFFERED)"}`);
console.log(`max inter-chunk gap=${maxGap}ms | gaps>1000ms=${gaps.filter(g=>g>1000).length} | total=${Date.now()-t0}ms`);
