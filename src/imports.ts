import { example, Example } from './problems';

export interface Samples { title:string; cases:Example[]; }
export function problemNumber(value:string) {
  const raw=value.trim();
  const number=/^(?:https?:\/\/(?:www\.)?acmicpc\.net\/problem\/)?([1-9]\d{0,8})\/?(?:[?#][^\s]*)?$/i.exec(raw)?.[1];
  if(!number) throw Error('BOJ 문제 번호 또는 https://www.acmicpc.net/problem/1000 형식의 주소를 입력하세요.');
  return number;
}

type Part={number:number;field:'stdin'|'expected';text:string};
function collect(parts:Part[]) {
  const items=new Map<number,Partial<Pick<Example,'stdin'|'expected'>>>();
  for(const {number,field,text} of parts) {
    const item=items.get(number)??{};
    if(item[field]!==undefined) throw Error('예제 '+number+'의 같은 항목이 두 번 나옵니다.');
    item[field]=text;
    items.set(number,item);
  }
  if(!items.size) throw Error('예제 입력과 출력을 찾지 못했습니다. 번호가 있는 예제 제목까지 포함해 붙여넣으세요.');
  return [...items.keys()].sort((a,b)=>a-b).map(n=>{
    const item=items.get(n)!;
    if(item.stdin===undefined || item.expected===undefined) throw Error('예제 '+n+'의 '+(item.stdin===undefined?'입력':'출력')+'이 빠졌습니다.');
    return {...example(n),stdin:item.stdin,expected:item.expected};
  });
}

export function parsePasted(raw:string):Samples {
  const lines=raw.replace(/\r\n?/g,'\n').split('\n');
  const header=/^\s*(?:#+\s*)?(?:예제\s*(입력|출력)|sample\s+(input|output))\s*#?(\d+)\s*(?:(?:복사|copy)\s*)?$/i;
  const tail=/^\s*(?:힌트|노트|출처|알고리즘 분류|채점 및 기타 정보|메모|문제를 만든 사람|notes?|hint|source)\s*$/i;
  const parts:Part[]=[];
  let title='';
  for(let i=0;i<lines.length;i++){
    const text=lines[i]!;
    if(!parts.length && /^\s*\d+번\s*[-:]/.test(text)) title=text.trim().slice(0,500);
    const h=header.exec(text);
    if(!h) continue;
    const number=Number(h[3]);
    const field=/^(입력|input)$/i.test(h[1]??h[2]!)?'stdin':'expected';
    let start=i+1;
    if(/^\s*(?:복사|copy)\s*$/i.test(lines[start]??'') && !/(복사|copy)\s*$/i.test(text)) start++;
    let end=start;
    while(end<lines.length && !header.test(lines[end]!) && !(field==='expected' && end>start && tail.test(lines[end]!))) end++;
    const body=lines.slice(start,end);
    if(end<lines.length && body.length && body[body.length-1]==='') body.pop();
    parts.push({number,field,text:body.join('\n')});
    if(end<lines.length && tail.test(lines[end]!)) break;
    i=end-1;
  }
  return {title,cases:collect(parts)};
}

function decode(html:string) {
  const chars:Record<string,string>={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:'\u00a0'};
  return html.replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]*>/g,'')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi,(match,id:string)=>{
      if(!id.startsWith('#')) return chars[id]??match;
      const n=Number(id.slice(1).replace(/^x/i,'0x'));
      return n<=0x10ffff?String.fromCodePoint(n):match;
    });
}
export function parsePage(html:string,number:string):Samples {
  const parts:Part[]=[];
  const title=html.match(/<span\b[^>]*\bid=["']problem_title["'][^>]*>([\s\S]*?)<\/span>/i)?.[1];
  for(const m of html.matchAll(/<pre\b[^>]*\bid=["']sample-(input|output)-(\d+)["'][^>]*>([\s\S]*?)<\/pre>/gi)) {
    parts.push({number:Number(m[2]),field:m[1]==='input'?'stdin':'expected',text:decode(m[3]!)});
  }
  return {title:('BOJ '+number+(title?' · '+decode(title).trim():'')).slice(0,500),cases:collect(parts)};
}

export async function fetchProblem(value:string,signal:AbortSignal):Promise<Samples> {
  const number=problemNumber(value);
  const response=await fetch('https://acmicpc.net/problem/'+number,{
    headers:{'User-Agent':'OpenJudge-Helper/0.3 (+https://github.com/Upsilion-Sigma-Eta/OpenJudge-Helper-VSCode)'},
    redirect:'error',credentials:'omit',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])
  });
  if(!response.ok || !response.body) throw Error('BOJ 문제를 읽을 수 없습니다. (HTTP '+response.status+')');
  const reader=response.body.getReader();
  let size=0;
  const chunks:Uint8Array[]=[];
  while(true){
    const part=await reader.read();
    if(part.done) break;
    size+=part.value.length;
    if(size>4*1024*1024) {await reader.cancel();throw Error('BOJ 페이지가 4 MiB를 초과했습니다. 예제 부분을 복사해 주세요.');}
    chunks.push(part.value);
  }
  return parsePage(Buffer.concat(chunks).toString('utf8'),number);
}
