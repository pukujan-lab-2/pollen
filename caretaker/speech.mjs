// Parse only a leading, top-level say string from visible JSON content.
// Ignore private deltas, commands, notes and unfinished escape sequences.
export function bubbleText(line){
  const first=line.match(/^.*?[.!?](?=\s|$)/u)?.[0]??line;
  const words=first.split(' ');
  if(words.length<=14)return first;
  return words.slice(0,14).join(' ').replace(/[,.:!?]+$/,'')+'…';
}
export function spokenPrefix(json){
  const m=/^\s*\{\s*"say"\s*:\s*"((?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*)(")?/.exec(json);
  if(!m)return '';
  let s;
  try{s=JSON.parse('"'+m[1]+'"')}catch{return ''}
  if(/[<>]|https?:|www\./i.test(s))return '';
  if(!m[2])s=s.replace(/\S+$/u,'');
  return bubbleText(s.replace(/[\u0000-\u001f\u007f\u2014\ufe31\ufe58]/g,' ').replace(/\s+/gu,' ').trim()).slice(0,140);
}
export async function readSpeech(response,publish){
  if(!response.headers.get('content-type')?.includes('text/event-stream'))return response.json();
  const decoder=new TextDecoder();
  let buffer='',content='',last='',usage;
  function take(line){
    if(!line.startsWith('data:'))return;
    const raw=line.slice(5).trim();
    if(!raw||raw==='[DONE]')return;
    const part=JSON.parse(raw);
    if(part.error)throw Error('Incomplete reply');
    if(part.usage)usage=part.usage;
    const visible=part.choices?.[0]?.delta?.content;
    if(typeof visible!=='string'||!visible)return;
    content+=visible;
    if(content.length>24000)throw Error('Reply too long');
    const next=spokenPrefix(content);
    if(next&&next!==last){publish(next);last=next}
  }
  for await(const bytes of response.body){
    buffer+=decoder.decode(bytes,{stream:true});
    let end;
    while((end=buffer.indexOf('\n'))!==-1){
      take(buffer.slice(0,end));buffer=buffer.slice(end+1);
    }
  }
  take(buffer+decoder.decode());
  return {usage,choices:[{message:{content}}]};
}
