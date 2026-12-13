package com.bookreader.shiye;

import java.io.EOFException;
import java.io.IOException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.util.Locale;
import javax.net.ssl.SSLHandshakeException;
import javax.net.ssl.SSLPeerUnverifiedException;

public final class NetworkRetryPolicy {
    private NetworkRetryPolicy(){}
    public static String httpMessage(int status){
        String prefix="网站返回 HTTP "+status;
        if(status>=500)return prefix+"：网站处理请求失败，也可能是站点对当前请求的限制；不能据此判断需要登录";
        if(status==401)return prefix+"：网站要求身份认证";
        if(status==403)return prefix+"：网站拒绝访问当前请求";
        if(status==404)return prefix+"：页面不存在或已移动";
        if(status==429)return prefix+"：请求过于频繁，请稍后重试";
        return prefix;
    }
    public static boolean isRetryable(IOException error){
        if(error instanceof SSLHandshakeException||error instanceof SSLPeerUnverifiedException)return false;
        if(error instanceof SocketException||error instanceof SocketTimeoutException||error instanceof EOFException)return true;
        String message=String.valueOf(error.getMessage()).toLowerCase(Locale.ROOT);
        return message.contains("connection reset")||message.contains("econnreset")||message.contains("unexpected end of stream")||message.contains("broken pipe");
    }
}
