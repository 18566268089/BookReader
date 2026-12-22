package com.bookreader.shiye;

import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** One URL-encoded search submission. No caller-controlled headers or methods. */
public final class SearchForm {
    private final URL page;
    private final byte[] body;

    public SearchForm(String referer, String encoded) throws IOException {
        page = new URL(referer);
        if (page.getUserInfo() != null || encoded == null || encoded.length() > 4096 ||
                !encoded.contains("=") || !encoded.matches("[A-Za-z0-9*._%+&=-]+")) {
            throw new IOException("搜索表单格式无效");
        }
        body = encoded.getBytes(StandardCharsets.US_ASCII);
    }

    private static int port(URL url) {
        return url.getPort() == -1 ? url.getDefaultPort() : url.getPort();
    }

    public void submit(HttpURLConnection connection) throws IOException {
        URL target = connection.getURL();
        if (!target.getProtocol().equals(page.getProtocol()) ||
                !target.getHost().equalsIgnoreCase(page.getHost()) || port(target) != port(page)) {
            throw new IOException("搜索表单必须与书源页面同源");
        }
        connection.setRequestMethod("POST");
        connection.setDoOutput(true);
        connection.setRequestProperty("Referer", page.toString());
        connection.setRequestProperty("Origin", page.getProtocol() + "://" + page.getAuthority());
        connection.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
        connection.setFixedLengthStreamingMode(body.length);
        try (OutputStream out = connection.getOutputStream()) {
            out.write(body);
        }
    }
}
