package com.bookreader.shiye;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/** Foreground-only LAN transport. The WebView handles trust and library data. */
final class LanTransport implements Closeable {
    static final int PORT=47839, MAX=48000;
    private volatile ServerSocket server;
    private volatile DatagramSocket discovery;
    private volatile Socket socket;
    private volatile String incoming="";
    private long lastBroadcast;
    private String id;
    private final Map<String,Peer> peers=new ConcurrentHashMap<>();
    private static final class Peer {
        final String id;
        final long seen=System.nanoTime();
        Peer(String id){this.id=id;}
    }

    private static List<InterfaceAddress> networks() throws SocketException {
        List<InterfaceAddress> result=new ArrayList<>();
        Enumeration<NetworkInterface> all=NetworkInterface.getNetworkInterfaces();
        while(all!=null&&all.hasMoreElements()){
            NetworkInterface nic=all.nextElement();
            if(!nic.isUp()||nic.isLoopback()||nic.isPointToPoint())continue;
            for(InterfaceAddress a:nic.getInterfaceAddresses()){
                if(a.getAddress() instanceof Inet4Address&&a.getAddress().isSiteLocalAddress()&&a.getNetworkPrefixLength()>0)result.add(a);
            }
        }
        return result;
    }
    private static int number(InetAddress a){
        int n=0;for(byte b:a.getAddress())n=(n<<8)|(b&255);return n;
    }
    private static boolean local(InetAddress address,List<InterfaceAddress> nets){
        if(!(address instanceof Inet4Address)||!address.isSiteLocalAddress())return false;
        boolean matches=false;
        for(InterfaceAddress a:nets){
            if(address.equals(a.getAddress())||address.equals(a.getBroadcast()))return false;
            int mask=-1<<(32-a.getNetworkPrefixLength());
            if(((number(address)^number(a.getAddress()))&mask)==0)matches=true;
        }
        return matches;
    }
    private static InetAddress parse(String ip) throws IOException {
        if(!ip.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}"))throw new IOException("请输入局域网 IPv4 地址");
        String[] parts=ip.split("\\.");
        byte[] bytes=new byte[4];
        for(int i=0;i<4;i++)bytes[i]=(byte)Integer.parseInt(parts[i]);
        InetAddress address=InetAddress.getByAddress(bytes);
        if(!ip.equals(address.getHostAddress())||!local(address,networks()))throw new IOException("请填写同一局域网内另一台设备的 IPv4 地址");
        return address;
    }
    private static void quiet(Closeable c){if(c!=null)try{c.close();}catch(IOException ignored){}}
    private synchronized void drop(){quiet(socket);socket=null;incoming="";}
    @Override public synchronized void close(){
        drop();quiet(server);server=null;quiet(discovery);discovery=null;peers.clear();
    }
    private static void configure(Socket s) throws IOException {
        s.setSoTimeout(90000);s.setTcpNoDelay(true);
    }
    private void accept(ServerSocket listener){
        while(!listener.isClosed()){
            Socket s=null;
            try{
                s=listener.accept();
                if(!local(s.getInetAddress(),networks()))continue;
                configure(s);
                synchronized(this){
                    if(listener!=server||socket!=null)continue;
                    socket=s;incoming=s.getInetAddress().getHostAddress();s=null;
                }
            }catch(IOException ignored){if(listener.isClosed())return;}
            finally{quiet(s);}
        }
    }
    private void receive(DatagramSocket udp){
        byte[] buf=new byte[64];
        while(!udp.isClosed()){
            try{
                DatagramPacket packet=new DatagramPacket(buf,buf.length);
                udp.receive(packet);
                String msg=new String(buf,0,packet.getLength(),StandardCharsets.US_ASCII);
                if(!msg.matches("SHIYE1 [a-f0-9]{16}")||msg.substring(7).equals(id)||!local(packet.getAddress(),networks()))continue;
                String ip=packet.getAddress().getHostAddress();
                if(peers.size()<64||peers.containsKey(ip))peers.put(ip,new Peer(msg.substring(7)));
            }catch(IOException ignored){if(udp.isClosed())return;}
        }
    }
    private synchronized void start(String device) throws IOException {
        if(!device.matches("[a-f0-9]{16}"))throw new IOException("设备标识无效");
        if(server!=null)return;
        if(networks().isEmpty())throw new IOException("未找到局域网，请连接 Wi-Fi");
        id=device;
        ServerSocket listener=new ServerSocket();
        try{listener.setReuseAddress(true);listener.bind(new InetSocketAddress("0.0.0.0",PORT));}
        catch(IOException ex){quiet(listener);throw ex;}
        server=listener;
        new Thread(()->accept(listener),"Reader-LAN-accept").start();
        try{
            DatagramSocket udp=new DatagramSocket(PORT);discovery=udp;
            udp.setBroadcast(true);
            new Thread(()->receive(udp),"Reader-LAN-discovery").start();
        }catch(IOException ex){quiet(discovery);discovery=null;} // Manual addresses remain available.
    }
    private String scan() throws IOException {
        List<String> addresses=new ArrayList<>(),found=new ArrayList<>();
        long now=System.nanoTime();
        DatagramSocket udp=discovery;
        boolean announce=udp!=null&&(lastBroadcast==0||now-lastBroadcast>2500000000L);
        for(InterfaceAddress a:networks()){
            addresses.add(a.getAddress().getHostAddress());
            if(announce&&a.getBroadcast()!=null){
                byte[] data=("SHIYE1 "+id).getBytes(StandardCharsets.US_ASCII);
                try{udp.send(new DatagramPacket(data,data.length,a.getBroadcast(),PORT));}catch(IOException ignored){}
            }
        }
        if(announce)lastBroadcast=now;
        for(Map.Entry<String,Peer> entry:peers.entrySet()){
            Peer peer=entry.getValue();
            if(now-peer.seen>12000000000L)peers.remove(entry.getKey(),peer);
            else found.add(peer.id+"@"+entry.getKey());
        }
        return String.join(",",addresses)+"|"+incoming+"|"+String.join(",",found);
    }

    static String readFrame(InputStream in) throws IOException {
        DataInputStream data=new DataInputStream(in);int n=data.readInt();
        if(n<=0||n>MAX)throw new IOException("无效的同步消息");
        byte[] bytes=new byte[n];data.readFully(bytes);
        return new String(bytes,StandardCharsets.UTF_8);
    }
    static void sendFrame(OutputStream out,String value) throws IOException {
        byte[] data=value.getBytes(StandardCharsets.UTF_8);
        if(data.length==0||data.length>MAX)throw new IOException("无效的同步消息");
        DataOutputStream stream=new DataOutputStream(out);
        stream.writeInt(data.length);stream.write(data);stream.flush();
    }
    String request(String op,String value) throws IOException {
        if("stop".equals(op)){close();return "";}
        if("start".equals(op)){start(value);return "";}
        if(server==null)throw new IOException("同步服务已关闭，请重新开启");
        if("scan".equals(op))return scan();
        if("drop".equals(op)){drop();return "";}
        if("connect".equals(op)){
            InetAddress address=parse(value);
            Socket s;
            synchronized(this){
                if(socket!=null||server==null)throw new IOException("已有设备连接，请稍后重试");
                s=new Socket(Proxy.NO_PROXY);socket=s;
            }
            s.connect(new InetSocketAddress(address,PORT),6000);configure(s);return "";
        }
        Socket s=socket;if(s==null)throw new IOException("连接已关闭");
        if("read".equals(op))return readFrame(s.getInputStream());
        if("send".equals(op)){sendFrame(s.getOutputStream(),value);return "";}
        throw new IOException("不支持的同步操作");
    }
}
