// TextEncoder only writes UTF-8. Build the two-byte GBK table on demand for legacy forms.
let gbkCodes;
export function encodeForm(params,charset){
  if(!/^gb(?:k|2312|18030)/i.test(charset))return params.toString();
  if(!gbkCodes){
    gbkCodes=new Map();
    const decoder=new TextDecoder('gbk'),pair=new Uint8Array(2);
    for(let hi=0x81;hi<=0xfe;hi++)for(let lo=0x40;lo<=0xfe;lo++){
      if(lo===0x7f)continue;
      pair[0]=hi;pair[1]=lo;
      const char=decoder.decode(pair);
      if(char!=='�')gbkCodes.set(char,'%'+hi.toString(16)+'%'+lo.toString(16));
    }
  }
  const encode=value=>Array.from(value,char=>{
    if(char.charCodeAt(0)<128)return new URLSearchParams([['',char]]).toString().slice(1);
    return gbkCodes.get(char)||encodeURIComponent('&#'+char.codePointAt(0)+';');
  }).join('');
  return [...params].map(([name,value])=>encode(name)+'='+encode(value)).join('&');
}
