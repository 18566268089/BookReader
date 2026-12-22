package com.bookreader.shiye;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.graphics.Insets;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.view.View;
import android.view.KeyEvent;
import android.media.AudioManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.*;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;

public class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final int PICK_FILE = 1, SAVE_FILE = 2;
    private WebView web;
    private FrameLayout viewport;
    private boolean fullscreen;
    private String readerUserAgent;
    private final java.net.CookieManager requestCookies=new java.net.CookieManager(null,CookiePolicy.ACCEPT_ORIGINAL_SERVER);
    private final Set<Integer> readerVolumeKeys=new HashSet<>();
    private OnBackInvokedCallback backCallback;
    private ValueCallback<Uri[]> fileCallback;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ExecutorService lanWorker = Executors.newFixedThreadPool(2);
    private final LanTransport lan = new LanTransport();
    private final GithubService githubService=new GithubService(this);
    private final ExecutorService githubWorker=Executors.newSingleThreadExecutor();
    private volatile boolean foreground,backgroundSession;
    private volatile int syncFlags;
    private boolean tickPending;
    private final Map<String, SaveTask> saves = new ConcurrentHashMap<>();
    private SaveTask selectedSave;
    private String selectedCall;
    private TextToSpeech tts;
    private boolean ttsReady;
    private final Set<String> speechCalls = ConcurrentHashMap.newKeySet();
    private static class SaveTask {
        final File file; final String name, mime; long size;
        SaveTask(File f, String n, String m) { file=f;name=n;mime=m; }
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=33){backCallback=this::onBackPressed;getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT,backCallback);}
        getWindow().setStatusBarColor(Color.rgb(249,248,244));
        getWindow().setNavigationBarColor(Color.rgb(249,248,244));
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        fullscreen=state!=null&&state.getBoolean("readerFullscreen",false);
        viewport=new FrameLayout(this);viewport.setBackgroundColor(Color.rgb(249,248,244));
        readerUserAgent=WebSettings.getDefaultUserAgent(this);
        web=new WebView(this);viewport.addView(web,new FrameLayout.LayoutParams(-1,-1));setContentView(viewport);
        // Resize the WebView's actual viewport. WebView.setPadding does not
        // reliably constrain CSS fixed elements or 100dvh on OEM WebViews.
        if(Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        viewport.setOnApplyWindowInsetsListener((v,insets)->{
            int left,top,right,bottom;
            if(Build.VERSION.SDK_INT>=30){
                Insets safe=insets.getInsets(fullscreen?WindowInsets.Type.ime():WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                left=safe.left;top=safe.top;right=safe.right;bottom=safe.bottom;
                if(fullscreen){Insets cutout=insets.getInsets(WindowInsets.Type.displayCutout());left=Math.max(left,cutout.left);right=Math.max(right,cutout.right);top=0;}
            }else{
                left=insets.getSystemWindowInsetLeft();top=insets.getSystemWindowInsetTop();right=insets.getSystemWindowInsetRight();bottom=insets.getSystemWindowInsetBottom();
                if(Build.VERSION.SDK_INT>=28&&insets.getDisplayCutout()!=null){
                    left=Math.max(left,insets.getDisplayCutout().getSafeInsetLeft());top=Math.max(top,insets.getDisplayCutout().getSafeInsetTop());
                    right=Math.max(right,insets.getDisplayCutout().getSafeInsetRight());bottom=Math.max(bottom,insets.getDisplayCutout().getSafeInsetBottom());
                }
                if(fullscreen){top=0;if(bottom<160*getResources().getDisplayMetrics().density)bottom=0;}
            }
            v.setPadding(left,top,right,bottom);
            if(Build.VERSION.SDK_INT>=30)return WindowInsets.CONSUMED;
            return insets.consumeSystemWindowInsets();
        });
        viewport.post(()->{applyFullscreen();viewport.requestApplyInsets();});
        WebSettings s=web.getSettings();
        s.setJavaScriptEnabled(true);s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);s.setJavaScriptCanOpenWindowsAutomatically(false);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        tts=new TextToSpeech(this,status->{
            ttsReady=status==TextToSpeech.SUCCESS;
            if(ttsReady)tts.setLanguage(Locale.SIMPLIFIED_CHINESE);
        });
        tts.setOnUtteranceProgressListener(new UtteranceProgressListener(){
            @Override public void onStart(String id){}
            @Override public void onDone(String id){if(speechCalls.remove(id))reply(id,new JSONObject());}
            @Override public void onError(String id){if(speechCalls.remove(id))fail(id,new IOException("朗读失败，请检查中文语音包"));}
        });
        web.addJavascriptInterface(new Bridge(),"BookReaderNative");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView v,String url){notifyFullscreen();}
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r) { return !isLocal(r.getUrl()); }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r) {
                Uri uri=r.getUrl();
                if(!isLocal(uri))return empty(403,"Forbidden");
                String p=uri.getPath();
                if(p==null||!p.startsWith("/web/")||p.contains("..")||p.contains("\\"))return empty(404,"Not found");
                String mime=p.endsWith(".html")?"text/html":p.endsWith(".mjs")?"text/javascript":p.endsWith(".css")?"text/css":p.endsWith(".svg")?"image/svg+xml":null;
                if(mime==null)return empty(404,"Not found");
                try {
                    Map<String,String> headers=new HashMap<>();headers.put("Cache-Control","no-cache");headers.put("X-Content-Type-Options","nosniff");
                    return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,getAssets().open(p.substring(1)));
                }catch(IOException ex){return empty(404,"Not found");}
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> callback,FileChooserParams params) {
                if(fileCallback!=null)fileCallback.onReceiveValue(null);
                fileCallback=callback;
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);intent.setType("*/*");
                intent.putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"text/plain","application/epub+zip","application/json","application/octet-stream"});
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try{startActivityForResult(intent,PICK_FILE);}catch(Exception ex){fileCallback.onReceiveValue(null);fileCallback=null;}
                return true;
            }
        });
        // Every launch uses the same HTTPS origin so IndexedDB survives process restarts.
        web.loadUrl(ORIGIN+"/web/index.html");
    }
    private boolean isLocal(Uri u){return "https".equals(u.getScheme())&&"appassets.androidplatform.net".equals(u.getHost())&&(u.getPort()==-1||u.getPort()==443);}
    private WebResourceResponse empty(int code,String message){return new WebResourceResponse("text/plain","UTF-8",code,message,Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
    private void reply(String id,JSONObject result){runOnUiThread(()->{if(web!=null)web.evaluateJavascript("window.bookReaderNativeResult("+JSONObject.quote(id)+","+result+")",null);});}
    private void fail(String id,Exception ex){try{reply(id,new JSONObject().put("error",ex.getMessage()==null?"操作失败":ex.getMessage()));}catch(Exception ignored){}}
    public class Bridge {
        // Flags: cloud transfer, LAN transfer, cloud automatic, LAN automatic.
        @JavascriptInterface public void syncPolicy(int flags){
            syncFlags=flags&15;
            if(syncFlags==0)runOnUiThread(()->{
                if(backgroundSession&&syncFlags==0)endBackgroundSync();
            });
        }
        @JavascriptInterface public boolean syncNotifications(){
            return getSystemService(android.app.NotificationManager.class).areNotificationsEnabled();
        }
        @JavascriptInterface public void requestSyncNotifications(){
            runOnUiThread(()->{
                if(!foreground)return;
                if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                        !=android.content.pm.PackageManager.PERMISSION_GRANTED){
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS},48);
                }else if(!syncNotifications()){
                    startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,getPackageName()));
                }
            });
        }
        @JavascriptInterface public void github(String id,String op,String json){
            githubWorker.execute(()->{
                try{
                    if("github".equals(op)&&!foreground&&(backgroundFlags()&5)==0)
                        throw new IOException("后台云同步已暂停");
                    reply(id,githubService.request(op,json));
                }
                catch(Exception ex){fail(id,ex);}
            });
        }
        @JavascriptInterface public void lanRequest(String id,String op,String value){
            lanWorker.execute(()->{
                try{
                    if(!lanAllowed()&&!"stop".equals(op))throw new IOException("后台同步已暂停");
                    String result=lan.request(op,value);
                    if(!lanAllowed())lan.close();
                    reply(id,new JSONObject().put("value",result));
                }catch(EOFException ex){fail(id,new IOException("对方已断开或取消同步"));}
                catch(Exception ex){fail(id,ex);}
            });
        }
        @JavascriptInterface public void getReaderStatus(String id){runOnUiThread(()->{try{
            JSONObject result=new JSONObject();
            Intent battery=registerReceiver(null,new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if(battery!=null){
                int level=battery.getIntExtra(BatteryManager.EXTRA_LEVEL,-1),scale=battery.getIntExtra(BatteryManager.EXTRA_SCALE,-1);
                if(level>=0&&scale>0)result.put("level",(double)level/scale);
                result.put("charging",battery.getIntExtra(BatteryManager.EXTRA_PLUGGED,0)!=0);
            }
            WindowInsets insets=viewport.getRootWindowInsets();
            float density=getResources().getDisplayMetrics().density;
            int top=0,bottom=0;
            if(insets!=null){
                if(Build.VERSION.SDK_INT>=28&&insets.getDisplayCutout()!=null)top=insets.getDisplayCutout().getSafeInsetTop();
                if(Build.VERSION.SDK_INT>=29)bottom=insets.getMandatorySystemGestureInsets().bottom;
            }
            result.put("safeTop",top/density).put("safeBottom",bottom/density);
            reply(id,result);
        }catch(Exception ex){fail(id,ex);}});}
        @JavascriptInterface public void setFullscreen(String id,boolean enabled){runOnUiThread(()->{try{
            fullscreen=enabled;applyFullscreen();reply(id,new JSONObject().put("fullscreen",fullscreen));
        }catch(Exception ex){fail(id,ex);}});}
        @JavascriptInterface public void speak(String id,String text,String rate){runOnUiThread(()->{try{
            if(!ttsReady)throw new IOException("语音引擎尚未就绪，请安装或启用中文语音包");
            int language=tts.isLanguageAvailable(Locale.SIMPLIFIED_CHINESE);
            if(language<0)throw new IOException("设备尚未安装中文语音包");
            tts.setSpeechRate(Math.max(0.75f,Math.min(2f,Float.parseFloat(rate))));speechCalls.add(id);
            if(tts.speak(text,TextToSpeech.QUEUE_ADD,null,id)==TextToSpeech.ERROR){speechCalls.remove(id);throw new IOException("无法开始朗读");}
        }catch(Exception ex){fail(id,ex);}});}
        @JavascriptInterface public void stopSpeech(String id){runOnUiThread(()->{cancelSpeech();reply(id,new JSONObject());});}
        @JavascriptInterface public void fetchPage(String id,String url){worker.execute(()->{try{reply(id,fetchWithRetry(url));}catch(Exception ex){fail(id,ex);}});}
        @JavascriptInterface public void postSearch(String id,String url,String referer,String body){
            worker.execute(()->{
                try{
                    // Do not retry a form submission after an ambiguous network failure.
                    reply(id,fetch(url,0,android.os.SystemClock.elapsedRealtime()+30000,new SearchForm(referer,body)));
                }catch(Exception ex){fail(id,ex);}
            });
        }
        @JavascriptInterface public void beginSave(String id,String name,String mime){worker.execute(()->{try{
            if(saves.size()>=3)throw new IOException("请先完成当前文件保存");
            String saveId=UUID.randomUUID().toString();SaveTask task=new SaveTask(File.createTempFile("export-",".tmp",getCacheDir()),name.replaceAll("[\\\\/:*?\"<>|]","_"),mime);
            saves.put(saveId,task);reply(id,new JSONObject().put("saveId",saveId));
        }catch(Exception ex){fail(id,ex);}});}
        @JavascriptInterface public void appendSave(String id,String saveId,String base64){worker.execute(()->{try{
            SaveTask task=saves.get(saveId);if(task==null)throw new IOException("保存任务已失效");byte[] bytes=Base64.decode(base64,Base64.DEFAULT);
            task.size+=bytes.length;if(task.size>128L*1024*1024)throw new IOException("导出文件超过 128 MB");
            try(FileOutputStream out=new FileOutputStream(task.file,true)){out.write(bytes);}reply(id,new JSONObject());
        }catch(Exception ex){SaveTask t=saves.remove(saveId);if(t!=null)t.file.delete();fail(id,ex);}});}
        @JavascriptInterface public void finishSave(String id,String saveId){runOnUiThread(()->{try{
            if(selectedSave!=null)throw new IOException("另一个保存窗口正在使用中");
            SaveTask task=saves.remove(saveId);if(task==null)throw new IOException("保存任务已失效");selectedSave=task;selectedCall=id;
            Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT);intent.addCategory(Intent.CATEGORY_OPENABLE);intent.setType(task.mime);intent.putExtra(Intent.EXTRA_TITLE,task.name);startActivityForResult(intent,SAVE_FILE);
        }catch(Exception ex){if(selectedSave!=null){selectedSave.file.delete();selectedSave=null;}fail(id,ex);}});}
    }
    private void notifyFullscreen(){if(web!=null)web.evaluateJavascript("window.bookReaderFullscreenChanged && window.bookReaderFullscreenChanged("+fullscreen+")",null);}
    private void applyFullscreen(){
        View decor=getWindow().getDecorView();
        if(Build.VERSION.SDK_INT>=28){
            WindowManager.LayoutParams attributes=getWindow().getAttributes();
            attributes.layoutInDisplayCutoutMode=Build.VERSION.SDK_INT>=30?WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS:WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(attributes);
        }
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController controller=getWindow().getInsetsController();
            if(controller!=null){
                controller.setSystemBarsAppearance(WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
                controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if(fullscreen)controller.hide(WindowInsets.Type.systemBars());else controller.show(WindowInsets.Type.systemBars());
            }
        }else{
            int flags=View.SYSTEM_UI_FLAG_LAYOUT_STABLE|View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            if(fullscreen)flags|=View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
            decor.setSystemUiVisibility(flags);
        }
        viewport.requestApplyInsets();notifyFullscreen();
    }
    @Override public void onWindowFocusChanged(boolean focused){super.onWindowFocusChanged(focused);if(focused&&viewport!=null)applyFullscreen();}
    @Override protected void onSaveInstanceState(Bundle state){state.putBoolean("readerFullscreen",fullscreen);super.onSaveInstanceState(state);}
    private void cancelSpeech(){if(tts!=null)tts.stop();for(String id:speechCalls)fail(id,new IOException("朗读已停止"));speechCalls.clear();}
    private JSONObject fetchWithRetry(String raw) throws Exception {
        final long deadline=android.os.SystemClock.elapsedRealtime()+30000;
        IOException last=null;int attempts=0;
        for(int attempt=0;attempt<3;attempt++){
            attempts++;
            try{return fetch(raw,0,deadline,null);}
            catch(IOException error){
                if(!NetworkRetryPolicy.isRetryable(error))throw new IOException(error.getMessage()+"\n\u8bf7\u6c42\u5730\u5740\uff1a"+raw,error);
                last=error;
                long delay=attempt==0?500:1200;
                if(attempt==2||android.os.SystemClock.elapsedRealtime()+delay+1000>=deadline)break;
                Thread.sleep(delay);
            }
        }
        throw new IOException("\u7f51\u7edc\u8fde\u63a5\u4e2d\u65ad\uff08"+(last==null?"timeout":last.getMessage())+"\uff09\uff0c\u5df2\u5c1d\u8bd5 "+attempts+" \u6b21\u3002\n\u8bf7\u6c42\u5730\u5740\uff1a"+raw+"\n\u8bf7\u5728\u540c\u4e00\u624b\u673a\u6d4f\u89c8\u5668\u6253\u5f00\u6b64\u5730\u5740\u68c0\u67e5\uff0c\u6216\u5207\u6362 Wi-Fi / \u79fb\u52a8\u6570\u636e\u540e\u91cd\u8bd5\u3002",last);
    }
    private JSONObject fetch(String raw,int redirects,long deadline,SearchForm form) throws Exception {

        if(redirects>5)throw new IOException("网站重定向过多");URL url=new URL(raw);
        if(!url.getProtocol().equals("https")&&!url.getProtocol().equals("http"))throw new IOException("只支持 HTTP / HTTPS");
        if(url.getUserInfo()!=null||(url.getPort()!=-1&&url.getPort()!=80&&url.getPort()!=443))throw new IOException("网址端口或认证信息不受支持");
        String host=url.getHost().toLowerCase(Locale.ROOT);
        boolean proxyCompatible="https".equals(url.getProtocol())&&("www.bqquge.org".equals(host)||"bqquge.org".equals(host));
        for(InetAddress a:InetAddress.getAllByName(url.getHost())){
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
        long remaining=deadline-android.os.SystemClock.elapsedRealtime();
        if(remaining<=0)throw new SocketTimeoutException("Request deadline exceeded");
        HttpURLConnection c=(HttpURLConnection)url.openConnection();c.setConnectTimeout((int)Math.min(10000,remaining));c.setReadTimeout((int)Math.min(10000,remaining));c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent",readerUserAgent);c.setRequestProperty("Accept","text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");c.setRequestProperty("Connection","close");c.setRequestProperty("Accept-Encoding","identity");
        c.setRequestProperty("Accept-Language","zh-CN,zh;q=0.9,en;q=0.6");c.setRequestProperty("Referer",new URL(url,".").toString());
        for(Map.Entry<String,List<String>> header:requestCookies.get(url.toURI(),Collections.emptyMap()).entrySet()){
            c.setRequestProperty(header.getKey(),String.join("; ",header.getValue()));
        }
        try{
            if(form!=null)form.submit(c);
            int status=c.getResponseCode();
            requestCookies.put(url.toURI(),c.getHeaderFields());
            if(status>=300&&status<400){
                String location=c.getHeaderField("Location");
                if(location==null)throw new IOException("重定向地址缺失");
                return fetch(new URL(url,location).toString(),redirects+1,deadline,status==307||status==308?form:null);
            }
            if(status!=200)throw new IOException(NetworkRetryPolicy.httpMessage(status));
            String type=c.getContentType();
            if(type!=null){
                String mime=type.split(";",2)[0].trim().toLowerCase(Locale.ROOT);
                if(!mime.startsWith("text/")&&!mime.startsWith("application/xhtml")&&!mime.equals("application/json")&&!mime.endsWith("+json"))
                    throw new IOException("链接没有返回网页或 JSON 文本");
            }
            String encoding=c.getContentEncoding();if(encoding==null)encoding="identity";
            InputStream body=c.getInputStream();
            if("gzip".equalsIgnoreCase(encoding))body=new GZIPInputStream(body);
            else if("deflate".equalsIgnoreCase(encoding))body=new InflaterInputStream(body);
            else if(!"identity".equalsIgnoreCase(encoding)){body.close();throw new IOException("网站返回了不支持的压缩格式："+encoding);}
            ByteArrayOutputStream buffer=new ByteArrayOutputStream();
            try(InputStream in=body){byte[] chunk=new byte[8192];int n;while(true){long readRemaining=deadline-android.os.SystemClock.elapsedRealtime();if(readRemaining<=0)throw new SocketTimeoutException("Read deadline exceeded");c.setReadTimeout((int)Math.min(10000,readRemaining));n=in.read(chunk);if(n==-1)break;if(android.os.SystemClock.elapsedRealtime()>deadline)throw new IOException("网站读取超时");if(buffer.size()+n>4*1024*1024)throw new IOException("网页解压后超过 4 MB");buffer.write(chunk,0,n);}}
            byte[] bytes=buffer.toByteArray();String head=new String(bytes,0,Math.min(bytes.length,4096),StandardCharsets.ISO_8859_1);
            Pattern pattern=Pattern.compile("charset\\s*=\\s*[\"']?([\\w-]+)",Pattern.CASE_INSENSITIVE);Matcher m=pattern.matcher((type==null?"":type)+" "+head);
            String charset=m.find()?m.group(1):"UTF-8";Charset cs;
            try{cs=Charset.forName(charset);}catch(Exception ex){cs=StandardCharsets.UTF_8;}
            String html=new String(bytes,cs);if(!m.reset().find()&&html.indexOf('\uFFFD')>=0)html=new String(bytes,Charset.forName("GB18030"));
            return new JSONObject().put("url",url.toString()).put("html",html);
        }finally{c.disconnect();}
    }
    @Override protected void onActivityResult(int request,int result,Intent data){super.onActivityResult(request,result,data);
        if(request==PICK_FILE&&fileCallback!=null){List<Uri> uris=new ArrayList<>();if(result==RESULT_OK&&data!=null){if(data.getClipData()!=null){for(int i=0;i<data.getClipData().getItemCount();i++)uris.add(data.getClipData().getItemAt(i).getUri());}else if(data.getData()!=null)uris.add(data.getData());}fileCallback.onReceiveValue(uris.isEmpty()?null:uris.toArray(new Uri[0]));fileCallback=null;}
        if(request==SAVE_FILE&&selectedSave!=null){SaveTask task=selectedSave;String call=selectedCall;selectedSave=null;selectedCall=null;Uri uri=data==null?null:data.getData();
            worker.execute(()->{try{if(result!=RESULT_OK||uri==null)throw new IOException("已取消保存");try(InputStream in=new FileInputStream(task.file);OutputStream out=getContentResolver().openOutputStream(uri)){if(out==null)throw new IOException("无法写入目标文件");byte[] buf=new byte[8192];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);}reply(call,new JSONObject());}catch(Exception ex){fail(call,ex);}finally{task.file.delete();}});
        }
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("Boolean(window.bookReaderBack && window.bookReaderBack())",value->{if(!"true".equals(value))finish();});
    }
    @Override public boolean onKeyDown(int keyCode,KeyEvent event){
        boolean volume=keyCode==KeyEvent.KEYCODE_VOLUME_UP||keyCode==KeyEvent.KEYCODE_VOLUME_DOWN;
        if(volume&&(readerVolumeKeys.contains(keyCode)||(fullscreen&&web!=null))){
            readerVolumeKeys.add(keyCode);
            // A physical press turns one page; holding the key never skips chapters.
            {
                int direction=keyCode==KeyEvent.KEYCODE_VOLUME_UP?-1:1;
                web.evaluateJavascript("Boolean(window.bookReaderVolumePage && window.bookReaderVolumePage("+direction+","+event.getRepeatCount()+"))",value->{
                    if(!"true".equals(value)){
                        AudioManager audio=(AudioManager)getSystemService(AUDIO_SERVICE);
                        if(audio!=null)audio.adjustStreamVolume(AudioManager.STREAM_MUSIC,direction<0?AudioManager.ADJUST_RAISE:AudioManager.ADJUST_LOWER,AudioManager.FLAG_SHOW_UI);
                    }
                });
            }
            return true;
        }
        return super.onKeyDown(keyCode,event);
    }
    @Override public boolean onKeyUp(int keyCode,KeyEvent event){
        if(readerVolumeKeys.remove(keyCode))return true;
        return super.onKeyUp(keyCode,event);
    }
    int backgroundFlags(){return backgroundSession?syncFlags:0;}
    private boolean lanAllowed(){return foreground||(backgroundFlags()&10)!=0;}
    void syncSignal(String event){
        if(web==null)return;
        boolean tick=event.equals("tick");
        if(tick&&tickPending)return;
        if(tick)tickPending=true;
        web.evaluateJavascript("window.bookReaderSyncSignal?.("+JSONObject.quote(event)+")",ignored->{if(tick)tickPending=false;});
    }
    private void endBackgroundSync(){
        backgroundSession=false;
        SyncService.end(this);
        if(!foreground){
            lan.close();
            if(web!=null)web.onPause();
        }
    }
    void stopBackgroundSync(){
        if(!backgroundSession)return;
        syncSignal("stop");
        endBackgroundSync();
    }
    @Override protected void onPause(){
        foreground=false;
        if(syncFlags!=0&&!isFinishing()&&!isChangingConfigurations()){
            backgroundSession=true;
            try{SyncService.begin(this);}
            catch(RuntimeException blocked){stopBackgroundSync();}
        }
        if(!lanAllowed())lan.close();
        super.onPause();readerVolumeKeys.clear();cancelSpeech();
        if(!backgroundSession&&web!=null)web.onPause();
    }
    @Override protected void onResume(){
        super.onResume();foreground=true;
        endBackgroundSync();
        if(web!=null){web.onResume();syncSignal("resume");}
        githubService.onResume();
    }
    @Override protected void onDestroy(){endBackgroundSync();if(Build.VERSION.SDK_INT>=33&&backCallback!=null)getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);lan.close();githubWorker.shutdownNow();lanWorker.shutdownNow();worker.shutdownNow();cancelSpeech();if(tts!=null)tts.shutdown();if(fileCallback!=null)fileCallback.onReceiveValue(null);for(SaveTask t:saves.values())t.file.delete();if(selectedSave!=null)selectedSave.file.delete();if(web!=null){web.removeJavascriptInterface("BookReaderNative");web.destroy();web=null;}super.onDestroy();}
}
