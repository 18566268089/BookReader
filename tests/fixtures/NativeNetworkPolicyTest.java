import com.bookreader.shiye.NetworkRetryPolicy;
import com.bookreader.shiye.SearchForm;
import java.io.*;
import java.net.*;
import javax.net.ssl.*;

public class NativeNetworkPolicyTest {
    static class Capture extends HttpURLConnection {
        final ByteArrayOutputStream body=new ByteArrayOutputStream();
        Capture(String url) throws Exception {super(new URL(url));}
        public OutputStream getOutputStream(){return body;}
        public boolean usingProxy(){return false;}
        public void disconnect(){}
        public void connect(){}
    }
    public static void main(String[] args) throws Exception {
        String query="searchkey=%E4%B9%A6&searchtype=title";
        SearchForm form=new SearchForm("https://books.example/",query);
        Capture search=new Capture("https://books.example/find");
        form.submit(search);
        if(!"POST".equals(search.getRequestMethod())||!query.equals(search.body.toString("US-ASCII"))
            ||!"application/x-www-form-urlencoded".equals(search.getRequestProperty("Content-Type")))
            throw new AssertionError("Wrong search submission");
        for(String target:new String[]{"https://other.example/","http://books.example/","https://books.example:80/"}){
            Capture foreign=new Capture(target);
            try{form.submit(foreign);throw new AssertionError("Foreign search target");}
            catch(IOException expected){if(foreign.body.size()!=0)throw new AssertionError("Leaked search");}
        }
        IOException[] retry={new SocketException("Connection reset"),new SocketTimeoutException("timeout"),new EOFException(),new IOException("ECONNRESET"),new IOException("unexpected end of stream")};
        for(IOException error:retry)if(!NetworkRetryPolicy.isRetryable(error))throw new AssertionError("Expected retry: "+error);
        IOException[] fail={new SSLHandshakeException("Certificate invalid"),new SSLPeerUnverifiedException("Hostname mismatch"),new IOException("HTTP 403"),new IOException("Response exceeds 4 MB"),new IOException("Blocked local address")};
        for(IOException error:fail)if(NetworkRetryPolicy.isRetryable(error))throw new AssertionError("Must not retry: "+error);
        if(NetworkRetryPolicy.httpMessage(500).contains("可能需要登录或验证"))throw new AssertionError("Misleading 500 message");
        if(!NetworkRetryPolicy.httpMessage(429).contains("频繁"))throw new AssertionError("Missing rate-limit hint");
        CookieManager cookies=new CookieManager(null,CookiePolicy.ACCEPT_ORIGINAL_SERVER);
        cookies.put(new URI("https://www.sudugu.cc/search"),java.util.Map.of("Set-Cookie",java.util.List.of("session=example; Path=/; Secure; HttpOnly")));
        String same=cookies.get(new URI("https://www.sudugu.cc/220/"),java.util.Map.of()).toString();
        if(!same.contains("session=example"))throw new AssertionError("Lost site session");
        if(cookies.get(new URI("https://other.example/"),java.util.Map.of()).toString().contains("session=example"))throw new AssertionError("Cross-site cookie leak");
        if(cookies.get(new URI("http://www.sudugu.cc/"),java.util.Map.of()).toString().contains("session=example"))throw new AssertionError("Secure cookie leak");
        System.out.println("Native retry policy verified");
    }
}
