export const modes = ['normal','strict','tokens','numeric'] as const;
export interface Comparison {
  mode: typeof modes[number];
  absoluteTolerance: number;
  relativeTolerance: number;
}
export const defaultComparison: Comparison = { mode:'normal', absoluteTolerance:1e-6, relativeTolerance:0 };
export const validTolerance = (n: unknown): n is number => typeof n==='number' && Number.isFinite(n) && n>=0;
export function validComparison(value: any): value is Comparison {
  return !!value && modes.includes(value.mode) && validTolerance(value.absoluteTolerance)
    && validTolerance(value.relativeTolerance);
}

interface Excerpt { before:string; mark:string; after:string }
export interface Difference {
  position:string;
  expected:Excerpt;
  actual:Excerpt;
  error?:string;
}
const symbols: Record<string,string> = {' ':'·','\t':'→','\n':'↵','\r':'␍'};
const visible = (s:string) => s.replace(/[ \t\r\n]/g,c=>symbols[c]!);
function excerpt(text:string, index:number):Excerpt {
  const character=String.fromCodePoint(text.codePointAt(index)??0);
  const start=Math.max(text.lastIndexOf('\n',index-1)+1,index-36,0);
  let end=text.indexOf('\n',index);
  if(end<0) end=text.length;
  else end++;
  return {
    before:visible(text.slice(start,index)),
    mark:index>=text.length?'⟨끝⟩':visible(character),
    after:visible(text.slice(index+character.length,Math.min(index+48,end)))
  };
}
function token(text?:string):Excerpt {
  return {before:'',mark:text===undefined?'⟨끝⟩':text.slice(0,160)+(text.length>160?'…':''),after:''};
}
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
function numberValue(text:string|undefined) {
  if(text===undefined || !decimal.test(text)) return;
  const n=Number(text);
  if(Number.isFinite(n)) return n;
}

// 경계에서 이진 부동소수점 변환에 의해 판정이 바뀌지 않도록 10진수로 계산한다.
type Decimal = { coefficient:bigint; power:number };
function parts(text:string):Decimal {
  const [mantissa, exponent] = text.toLowerCase().split('e') as [string,string?];
  return {coefficient:BigInt(mantissa.replace('.','')),
    power:Number(exponent??0)-(mantissa.split('.')[1]?.length??0)};
}
function exactWithin(e:string,a:string,options:Comparison) {
  const numbers=[e,a,String(options.absoluteTolerance),String(options.relativeTolerance)].map(parts);
  const [x,y,abs,rel]=numbers as [Decimal,Decimal,Decimal,Decimal];
  const scale=Math.min(x.power,y.power,abs.power,x.power+rel.power);
  const align=(n:Decimal)=>n.coefficient * 10n**BigInt(n.power-scale);
  const magnitude=(n:bigint)=>n<0n?-n:n;
  const error=magnitude(align(x)-align(y));
  return error<=align(abs) || error<=magnitude(align({coefficient:x.coefficient*rel.coefficient,power:x.power+rel.power}));
}
function tokens(expected:string, actual:string, options:Comparison):Difference|undefined {
  const left=expected.matchAll(/\S+/g), right=actual.matchAll(/\S+/g);
  for(let i=1; ; i++) {
    const e:string|undefined=left.next().value?.[0];
    const a:string|undefined=right.next().value?.[0];
    if(e===undefined && a===undefined) return;
    if(e===a) continue;
    const diff:Difference={position:'토큰 '+i,expected:token(e),actual:token(a)};
    if(options.mode==='numeric') {
      const x=numberValue(e),y=numberValue(a);
      if(x!==undefined && y!==undefined) {
        const error=Math.abs(x-y);
        const limit=Math.max(options.absoluteTolerance,options.relativeTolerance*Math.abs(x));
        const bounded=[e!,a!].every(v=>v.length<=128 && Math.abs(Number(v.toLowerCase().split('e')[1]??0))<=500);
        const near=Math.abs(error-limit)<=Number.EPSILON*Math.max(Math.abs(x),Math.abs(y),limit)*4;
        if(bounded && (near || !Number.isFinite(error)) ? exactWithin(e!,a!,options) : error<=limit) continue;
        diff.error='오차 '+error+' · 허용 '+limit;
      }
    }
    return diff;
  }
}

export function compare(expected:string, actual:string, options:Comparison):Difference|undefined {
  if(options.mode==='tokens' || options.mode==='numeric') return tokens(expected,actual,options);
  const normalize=(text:string)=>text.replace(/\r\n/g,'\n').replace(/\n$/,'');
  const left=options.mode==='normal'?normalize(expected):expected;
  const right=options.mode==='normal'?normalize(actual):actual;
  if(left===right) return;
  let index=0, line=1, column=1;
  while(index<left.length && left.codePointAt(index)===right.codePointAt(index)) {
    if(left[index]==='\n') {line++; column=1;} else column++;
    index+=left.codePointAt(index)!>0xffff?2:1;
  }
  return {position:line+'행 '+column+'열',expected:excerpt(left,index),actual:excerpt(right,index)};
}
