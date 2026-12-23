import net from 'node:net';

// These are explicitly supplied book sources. Only hostname-based HTTPS requests
// may use a proxy's synthetic benchmark address; direct IP input stays blocked.
const fakeIpSources=new Set(['bqquge.org','www.bqquge.org','sudugu.cc','www.sudugu.cc',
  'www.biquge7.xyz','www.biquge8.xyz','www.17k.com','www.zggdwx.com','www.guoxuemeng.com','www.guwendao.net','www.gushiji.org','www.diancang.xyz','cdn.jsdelivr.net','raw.githubusercontent.com']);

export function isFakeIpAddress(address) {
  if(net.isIP(address)!==4)return false;
  const [a,b]=address.split('.').map(Number);
  return a===198&&(b===18||b===19);
}

export function isPublicAddress(address) {
  const family=net.isIP(address);
  if(family===6){
    if(address.includes('%'))return false;
    // Normalize equivalent IPv6 spellings before testing special ranges.
    const a=new URL(`http://[${address}]/`).hostname.slice(1,-1).toLowerCase();
    return /^[23]/.test(a)&&!a.startsWith('2001:db8:')&&!a.startsWith('2001:0:')&&!a.startsWith('2001::')&&!a.startsWith('2002:');
  }
  if(family!==4)return false;
  const [a,b,c]=address.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||
    (a===169&&b===254)||(a===172&&b>=16&&b<=31)||
    (a===192&&b===168)||(a===192&&b===0&&(c===0||c===2))||
    (a===100&&b>=64&&b<=127)||isFakeIpAddress(address)||
    (a===198&&b===51&&c===100)||(a===203&&b===0&&c===113));
}

export function validateTarget(url) {
  if(!['','80','443'].includes(url.port))throw new Error('仅支持标准网页端口');
  const host=url.hostname.replace(/^\[|\]$/g,'');
  if(net.isIP(host)&&!isPublicAddress(host))throw blockedAddress(host,[host]);
}

function blockedAddress(host,addresses) {
  const error=new Error(`不允许抓取本机或内网地址（${host} → ${addresses.join(', ')||'空地址'}）`);
  error.code='ERR_RESTRICTED_ADDRESS';return error;
}

export function selectResolvedAddress(url,addresses) {
  const host=url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
  const proxyCompatible=url.protocol==='https:'&&!url.port&&fakeIpSources.has(host);
  if(!addresses.length||addresses.some(a=>!isPublicAddress(a.address)&&!(proxyCompatible&&isFakeIpAddress(a.address)))){
    throw blockedAddress(host,addresses.map(a=>a.address));
  }
  const publicAddresses=addresses.filter(a=>isPublicAddress(a.address));
  const candidates=publicAddresses.length?publicAddresses:addresses;
  const selected=candidates.find(a=>net.isIP(a.address)===4)||candidates[0];
  return {address:selected.address,family:net.isIP(selected.address)};
}
