package app.qixi.bigbeehive;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/** A WebSocket (RFC 6455) over https, text messages only: Android has none of its own. One thread at a time. */
final class Ws implements Closeable {
    /** The server didn't open one. */
    static final class Refused extends IOException {
        final int status;

        Refused(int status) {
            super("refused: " + status);
            this.status = status;
        }
    }

    /** A file of 2 MB in base64, with room to spare. */
    private static final int MOST = 8 * 1024 * 1024, HEAD = 16 * 1024, CONNECT_MS = 10_000;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final Socket socket;
    private final InputStream in;
    private final OutputStream out;

    private Ws(Socket socket) throws IOException {
        this.socket = socket;
        in = new BufferedInputStream(socket.getInputStream(), 32 * 1024);
        out = socket.getOutputStream();
    }

    /** `at`: https://… ; the certificate must be right and for this name. */
    static Ws open(URI at, Map<String, String> head, int waitMs) throws IOException {
        if (!"https".equals(at.getScheme())) throw new IOException("only https");
        String host = at.getHost();
        int port = at.getPort() < 0 ? 443 : at.getPort();
        Socket plain = connect(host, port);
        Ws ws = null;
        try {
            plain.setSoTimeout(waitMs);
            plain.setTcpNoDelay(true);
            SSLSocket s = (SSLSocket) ((SSLSocketFactory) SSLSocketFactory.getDefault()).createSocket(plain, host, port, true);
            SSLParameters p = s.getSSLParameters();
            p.setEndpointIdentificationAlgorithm("HTTPS"); // else a socket takes any good certificate, whoever's it is
            s.setSSLParameters(p);
            s.startHandshake();
            ws = new Ws(s);
            ws.greet(at.getRawPath(), port == 443 ? host : host + ":" + port, head);
            return ws;
        } catch (IOException | RuntimeException e) {
            if (ws != null) ws.close();
            plain.close();
            throw e;
        }
    }

    private static Socket connect(String host, int port) throws IOException {
        IOException last = null;
        for (InetAddress a : InetAddress.getAllByName(host)) {
            Socket s = new Socket();
            try {
                s.connect(new InetSocketAddress(a, port), CONNECT_MS);
                return s;
            } catch (IOException e) {
                last = e;
                s.close();
            }
        }
        throw last == null ? new IOException("no address") : last;
    }

    private void greet(String path, String host, Map<String, String> head) throws IOException {
        byte[] nonce = new byte[16];
        RANDOM.nextBytes(nonce);
        String key = Base64.getEncoder().encodeToString(nonce);
        StringBuilder b = new StringBuilder("GET ").append(path).append(" HTTP/1.1\r\nHost: ").append(host).append("\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ").append(key).append("\r\n");
        for (Map.Entry<String, String> h : head.entrySet()) {
            if (!h.getValue().matches("[\\x20-\\x7e]+")) throw new IOException("not for a header");
            b.append(h.getKey()).append(": ").append(h.getValue()).append("\r\n");
        }
        out.write(b.append("\r\n").toString().getBytes(StandardCharsets.US_ASCII));
        out.flush();
        int[] left = {HEAD};
        String first = line(left);
        if (!first.matches("HTTP/1\\.1 [0-9]{3}( .*)?")) throw new IOException("no HTTP");
        int status = Integer.parseInt(first.substring(9, 12));
        if (status != 101) throw new Refused(status);
        String accept = null;
        for (String l; !(l = line(left)).isEmpty(); ) if (l.toLowerCase(Locale.ROOT).startsWith("sec-websocket-accept:")) accept = l.substring(21).trim();
        try {
            byte[] want = MessageDigest.getInstance("SHA-1").digest((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").getBytes(StandardCharsets.US_ASCII));
            if (!Base64.getEncoder().encodeToString(want).equals(accept)) throw new IOException("no WebSocket");
        } catch (GeneralSecurityException e) {
            throw new IOException("no SHA-1");
        }
    }

    private String line(int[] left) throws IOException {
        StringBuilder b = new StringBuilder();
        for (int c; (c = in.read()) != '\n'; b.append((char) c)) {
            if (c < 0) throw new EOFException();
            if (--left[0] < 0) throw new IOException("too long");
        }
        return b.toString().trim();
    }

    void send(String text) throws IOException {
        frame(1, text.getBytes(StandardCharsets.UTF_8));
    }

    private void frame(int kind, byte[] data) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(data.length + 14);
        b.write(0x80 | kind);
        int n = data.length;
        if (n < 126) b.write(0x80 | n);
        else if (n < 65536) {
            b.write(0x80 | 126);
            b.write(n >> 8);
            b.write(n);
        } else {
            b.write(0x80 | 127);
            for (int i = 7; i >= 0; i--) b.write((int) ((long) n >> (8 * i)));
        }
        byte[] mask = new byte[4];
        RANDOM.nextBytes(mask);
        b.write(mask, 0, 4);
        for (int i = 0; i < n; i++) b.write(data[i] ^ mask[i & 3]);
        b.writeTo(out);
        out.flush();
    }

    /** The next text message; `until`: System.nanoTime() at which waiting ends. */
    String read(long until) throws IOException {
        ByteArrayOutputStream all = null;
        for (;;) {
            int a = one(until), b = one(until), kind = a & 15;
            if ((b & 0x80) != 0 || (a & 0x70) != 0) throw new IOException("not as agreed");
            long n = b & 127;
            if (n == 126) n = (long) one(until) << 8 | one(until);
            else if (n == 127) {
                n = 0;
                for (int i = 0; i < 8; i++) n = n << 8 | one(until);
            }
            if (n < 0 || n > MOST || (all != null && all.size() + n > MOST)) throw new IOException("too much");
            byte[] data = new byte[(int) n];
            for (int at = 0; at < data.length; ) {
                limit(until);
                int got = in.read(data, at, data.length - at);
                if (got < 0) throw new EOFException();
                at += got;
            }
            if (kind == 8) throw new EOFException();
            if (kind == 9) frame(10, data);
            if (kind > 2) continue;
            if ((kind == 0) != (all != null)) throw new IOException("not as agreed");
            if (all == null) all = new ByteArrayOutputStream(data.length);
            all.write(data, 0, data.length);
            if ((a & 0x80) != 0) return new String(all.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    private int one(long until) throws IOException {
        limit(until);
        int c = in.read();
        if (c < 0) throw new EOFException();
        return c;
    }

    private void limit(long until) throws IOException {
        long ms = (until - System.nanoTime()) / 1_000_000;
        if (ms <= 0) throw new SocketTimeoutException();
        socket.setSoTimeout((int) Math.min(ms, 600_000));
    }

    @Override
    public void close() {
        try {
            socket.close();
        } catch (IOException e) {
            // It is gone either way.
        }
    }
}
