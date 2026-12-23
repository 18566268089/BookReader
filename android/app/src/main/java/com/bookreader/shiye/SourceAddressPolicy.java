package com.bookreader.shiye;

import java.io.IOException;
import java.net.InetAddress;
import java.net.URL;
import java.util.Locale;

/** Check every destination, including redirects. Keep in sync with scripts/address-policy.mjs. */
public final class SourceAddressPolicy {
    private SourceAddressPolicy() {}

    // The curated directory rules target desktop markup on both platforms.
    static boolean isCatalogHost(String host){
        return "www.biquge7.xyz".equals(host)||"www.biquge8.xyz".equals(host)
                ||"www.17k.com".equals(host)||"www.zggdwx.com".equals(host)
                ||"www.guoxuemeng.com".equals(host)||"www.guwendao.net".equals(host)
                ||"www.gushiji.org".equals(host)||"www.diancang.xyz".equals(host);
    }

    public static void check(URL url,InetAddress[] addresses) throws IOException {
        String host=url.getHost().toLowerCase(Locale.ROOT);
        boolean proxyCompatible="https".equals(url.getProtocol())&&(url.getPort()==-1||url.getPort()==443)
                &&(isCatalogHost(host)||"www.bqquge.org".equals(host)||"bqquge.org".equals(host)
                ||"www.sudugu.cc".equals(host)||"sudugu.cc".equals(host)
                ||"cdn.jsdelivr.net".equals(host)
                ||"raw.githubusercontent.com".equals(host));
        if(addresses.length==0)throw new IOException("无法解析网站域名");
        for(InetAddress a:addresses){
            String blocked="不允许抓取本机或内网地址（"+host+" → "+a.getHostAddress()+"）";
            if(a.isAnyLocalAddress()||a.isLoopbackAddress()||a.isLinkLocalAddress()||a.isSiteLocalAddress()||a.isMulticastAddress())throw new IOException(blocked);
            byte[] b=a.getAddress();
            if(b.length==4){
                int x=b[0]&255,y=b[1]&255,z=b[2]&255;
                boolean fake=x==198&&(y==18||y==19);
                if(x==0||x>=224||(x==100&&y>=64&&y<=127)||(x==192&&y==0&&(z==0||z==2))||(x==198&&y==51&&z==100)||(x==203&&y==0&&z==113)||(fake&&!proxyCompatible))throw new IOException(blocked);
            }else{
                int x=b[0]&255,y=b[1]&255,z=b[2]&255,w=b[3]&255;
                if((x&0xe0)!=0x20||(x==0x20&&y==0x02)||(x==0x20&&y==0x01&&((z==0xdb&&w==0xb8)||(z==0&&w==0))))throw new IOException(blocked);
            }
        }
    }
}
