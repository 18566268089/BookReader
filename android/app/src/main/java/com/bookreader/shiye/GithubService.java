package com.bookreader.shiye;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.security.keystore.*;
import android.util.Base64;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;

final class GithubService {
    private static final String REPO="18566268089/BookReader", ALIAS="BookReader-v1";
    private final Activity activity;
    private boolean pendingInstall;
    GithubService(Activity activity){this.activity=activity;}

    private static String vault(String value,boolean seal) throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(seal&&!store.containsAlias(ALIAS)){
            KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
            generator.generateKey();
        }
        Key key=store.getKey(ALIAS,null);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        if(seal){
            cipher.init(Cipher.ENCRYPT_MODE,key);
            return Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+"."+Base64.encodeToString(cipher.doFinal(value.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
        }
        String[] pair=value.split("\\.",2);
        cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,Base64.decode(pair[0],Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(pair[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
    }
    private static HttpsURLConnection open(URL url) throws IOException {
        HttpsURLConnection c=(HttpsURLConnection)url.openConnection();
        c.setInstanceFollowRedirects(false);c.setConnectTimeout(15000);c.setReadTimeout(60000);
        c.setUseCaches(false);c.setRequestProperty("User-Agent","Shiye-Reader");
        return c;
    }
    private static JSONObject api(JSONObject a,boolean latest) throws Exception {
        String method="GET",suffix=REPO+"/releases/latest";
        if(!latest){
            String repo=a.getString("repo"),path=a.optString("path","");
            method=a.optString("method","GET");
            if(!repo.matches("[-\\w]+/[-\\w.]+")||repo.matches(".*/\\.{1,2}")||
               !a.getString("token").matches("[-\\w]+")||!method.matches("GET|PUT|DELETE")||
               !path.matches("(index\\.json|snapshots(/[0-9W-]+\\.json)?|objects/[0-9a-f-]{36}\\.json)?")||
               (!"GET".equals(method)&&!path.endsWith(".json"))||("DELETE".equals(method)&&!path.startsWith("snapshots/")))
                throw new IOException("无效的备份请求");
            suffix=repo+(path.isEmpty()?"":"/contents/bookreader/"+path);
        }
        HttpsURLConnection c=open(new URL("https://api.github.com/repos/"+suffix));
        try{
            c.setRequestMethod(method);c.setRequestProperty("Accept","application/vnd.github+json");
            if(!latest){
                c.setRequestProperty("Authorization","Bearer "+a.getString("token"));
                if(!a.isNull("etag")&&!a.optString("etag").isEmpty())c.setRequestProperty("If-None-Match",a.getString("etag"));
                if(!"GET".equals(method)){
                    byte[] data=a.getJSONObject("body").toString().getBytes(StandardCharsets.UTF_8);
                    if(data.length>1200000)throw new IOException("同步分块过大");
                    c.setRequestProperty("Content-Type","application/json");c.setDoOutput(true);c.setFixedLengthStreamingMode(data.length);
                    try(OutputStream out=c.getOutputStream()){out.write(data);}
                }
            }
            int code=c.getResponseCode();
            JSONObject result=new JSONObject().put("status",code).put("etag",c.getHeaderField("ETag"));
            if(code!=304){
                try(InputStream in=code>=400?c.getErrorStream():c.getInputStream()){
                    if(in!=null){
                        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buf=new byte[16384];int n;
                        while((n=in.read(buf))!=-1){
                            if(out.size()+n>2000000)throw new IOException("GitHub 返回文件过大");
                            out.write(buf,0,n);
                        }
                        if(out.size()>0)result.put("data",new JSONTokener(out.toString("UTF-8")).nextValue());
                    }
                }
            }
            return result;
        }finally{c.disconnect();}
    }
    JSONObject request(String op,String args) throws Exception {
        JSONObject a=new JSONObject(args);
        switch(op){
            case "seal":case "unseal":return new JSONObject().put("value",vault(a.getString("value"),op.equals("seal")));
            case "github":case "latest":return api(a,op.equals("latest"));
            case "install":download(a);return new JSONObject().put("ok",true);
            default:throw new IOException("未知操作");
        }
    }
    private void download(JSONObject a) throws Exception {
        String version=a.getString("version");
        long size=a.getLong("size");
        if(!version.matches("[0-9]+\\.[0-9]+\\.[0-9]+")||size<=0||size>128*1024*1024)throw new IOException("更新信息无效");
        URL url=new URL("https://github.com/"+REPO+"/releases/download/v"+version+"/BookReader-"+version+".apk");
        File output=new File(activity.getCacheDir(),"reader-candidate.apk");
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        for(int i=0;i<5;i++){
            String host=url.getHost();
            if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||
               !(host.equals("github.com")||host.endsWith(".githubusercontent.com")))throw new IOException("更新下载地址无效");
            HttpsURLConnection c=open(url);
            try{
                int code=c.getResponseCode();
                if(code==302||code==301||code==307||code==308){url=new URL(url,c.getHeaderField("Location"));continue;}
                if(code!=200)throw new IOException("下载更新失败，HTTP "+code);
                try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(output)){
                    byte[] buf=new byte[65536];int n;long total=0;
                    while((n=in.read(buf))!=-1){
                        total+=n;if(total>size)throw new IOException("安装包超出预期大小");
                        digest.update(buf,0,n);out.write(buf,0,n);
                    }
                    if(total!=size)throw new IOException("安装包不完整");
                }
                StringBuilder hash=new StringBuilder();
                for(byte b:digest.digest())hash.append(String.format("%02x",b&255));
                if(!hash.toString().equals(a.getString("sha256")))throw new IOException("安装包摘要校验失败");
                File apk=new File(activity.getCacheDir(),"reader-update.apk");
                verify(output,version);
                if(!output.renameTo(apk))throw new IOException("保存安装包失败");
                activity.runOnUiThread(()->{
                    if(!activity.getPackageManager().canRequestPackageInstalls()){
                        pendingInstall=true;
                        launch(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName())));
                    }else install();
                });
                return;
            }finally{c.disconnect();}
        }
        throw new IOException("更新下载重定向过多");
    }
    private static android.content.pm.Signature[] signers(PackageInfo p){
        return Build.VERSION.SDK_INT>=28?p.signingInfo.getApkContentsSigners():p.signatures;
    }
    private void verify(File apk,String version) throws Exception {
        PackageManager pm=activity.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo local=pm.getPackageInfo(activity.getPackageName(),flags);
        PackageInfo next=pm.getPackageArchiveInfo(apk.getPath(),flags);
        if(next==null||!local.packageName.equals(next.packageName)||!version.equals(next.versionName)||next.versionCode<=local.versionCode)
            throw new IOException("安装包的应用或版本不匹配");
        if(signers(local)==null||signers(local).length==0||!Arrays.equals(signers(local),signers(next)))
            throw new IOException("新版签名与当前安装包不同，已阻止安装。请先备份书库");
    }
    private void launch(Intent intent){
        try{activity.startActivity(intent);}
        catch(ActivityNotFoundException e){android.widget.Toast.makeText(activity,"未找到系统安装器或授权设置",android.widget.Toast.LENGTH_LONG).show();}
    }
    private void install(){
        Uri uri=Uri.parse("content://"+activity.getPackageName()+".update/reader-update.apk");
        launch(new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
    }
    void onResume(){
        if(!pendingInstall)return;
        pendingInstall=false;
        if(activity.getPackageManager().canRequestPackageInstalls())install();
    }
}
