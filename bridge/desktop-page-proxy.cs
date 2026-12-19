using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading.Tasks;

// DSH desktop-host reverse proxy v3.
// Listens on 0.0.0.0:<listenPort>. For EVERY HTTP request on a keep-alive
// connection, rewrites Host/Origin to the cookie authority and injects the
// signed auth cookie, then forwards to 127.0.0.1:<desktopPort>.
// Handles Content-Length bodies, chunked request bodies, pipelining, and
// WebSocket upgrades (rewrite the upgrade request once, then raw duplex).
public class DshProxy
{
    static string CookieName = "";
    static string CookieValue = "";
    static string BackendHost = "127.0.0.1";
    static int BackendPort = 63180;
    static int AuthorityPort = 63180;

    public static int Main(string[] args)
    {
        if (args.Length < 5)
        {
            Console.Error.WriteLine("usage: proxy.exe <listenPort> <desktopPort> <authorityPort> <cookieName> <cookieValue> [logPath]");
            return 1;
        }
        int listenPort = int.Parse(args[0]);
        BackendPort = int.Parse(args[1]);
        AuthorityPort = int.Parse(args[2]);
        CookieName = args[3];
        CookieValue = args[4];
        string log = args.Length >= 6 ? args[5] : null;

        var listener = new TcpListener(IPAddress.Any, listenPort);
        try { listener.Start(); }
        catch { return 0; }
        Log(log, "[proxy v3] listen 0.0.0.0:" + listenPort + " -> " + BackendHost + ":" + BackendPort + " host " + BackendHost + ":" + AuthorityPort);

        while (true)
        {
            TcpClient client;
            try { client = listener.AcceptTcpClient(); }
            catch { continue; }
            var c = client;
            Task.Run(() => Handle(c, log));
        }
    }

    static void Handle(TcpClient client, string log)
    {
        TcpClient up = null;
        try
        {
            NetworkStream cs = client.GetStream();
            up = new TcpClient(BackendHost, BackendPort);
            NetworkStream us = up.GetStream();

            // Responses and WS frames from backend are forwarded as-is for the life of the connection.
            Task down = Task.Run(() => Pump(us, cs));

            byte[] leftover = new byte[0];
            while (true)
            {
                ParsedRequest req;
                try { req = ReadNextRequest(cs, ref leftover); }
                catch { break; }
                if (req == null) break;

                byte[] newHead = RewriteHeaders(req.HeaderLines);
                us.Write(newHead, 0, newHead.Length);

                if (req.IsChunked)
                {
                    leftover = ForwardChunkedBody(cs, us, leftover);
                }
                else if (req.ContentLength > 0)
                {
                    leftover = ForwardFixedBody(cs, us, leftover, req.ContentLength);
                }
                // else: no body

                us.Flush();

                if (req.IsUpgrade)
                {
                    // After the upgrade request, remaining client bytes are raw frames.
                    if (leftover.Length > 0)
                    {
                        us.Write(leftover, 0, leftover.Length);
                        us.Flush();
                        leftover = new byte[0];
                    }
                    Pump(cs, us);
                    break;
                }
            }

            try { Task.WaitAny(new[] { down }, 2000); } catch { }
            try { cs.Close(); } catch { }
            try { us.Close(); } catch { }
            try { client.Close(); } catch { }
            try { up.Close(); } catch { }
        }
        catch (Exception e)
        {
            Log(log, "[proxy] err: " + e.Message);
            try { client.Close(); } catch { }
            try { if (up != null) up.Close(); } catch { }
        }
    }

    class ParsedRequest
    {
        public string[] HeaderLines;
        public bool IsUpgrade;
        public bool IsChunked;
        public long ContentLength;
    }

    static ParsedRequest ReadNextRequest(NetworkStream cs, ref byte[] leftover)
    {
        MemoryStream headBuf = new MemoryStream();
        if (leftover.Length > 0)
        {
            headBuf.Write(leftover, 0, leftover.Length);
            leftover = new byte[0];
        }

        byte[] one = new byte[1];
        int marker = 0;
        // Count CRLFCRLF on the accumulated buffer
        while (true)
        {
            byte[] cur = headBuf.ToArray();
            int sep = IndexOf(cur, Encoding.ASCII.GetBytes("\r\n\r\n"));
            if (sep >= 0)
            {
                byte[] headerPart = new byte[sep];
                Array.Copy(cur, 0, headerPart, 0, sep);
                int after = sep + 4;
                leftover = new byte[cur.Length - after];
                Array.Copy(cur, after, leftover, 0, leftover.Length);

                string head = Encoding.ASCII.GetString(headerPart);
                if (string.IsNullOrEmpty(head)) return null;
                string[] lines = head.Split(new[] { "\r\n" }, StringSplitOptions.None);
                if (lines.Length == 0 || string.IsNullOrEmpty(lines[0])) return null;

                bool isUpgrade = false, isChunked = false, hasContentLength = false;
                long contentLength = 0;
                for (int i = 1; i < lines.Length; i++)
                {
                    if (lines[i].StartsWith("Upgrade:", StringComparison.OrdinalIgnoreCase)) isUpgrade = true;
                    else if (lines[i].StartsWith("Transfer-Encoding:", StringComparison.OrdinalIgnoreCase))
                    {
                        if (lines[i].IndexOf("chunked", StringComparison.OrdinalIgnoreCase) >= 0) isChunked = true;
                    }
                    else if (lines[i].StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                    {
                        hasContentLength = true;
                        long.TryParse(lines[i].Substring(lines[i].IndexOf(':') + 1).Trim(), out contentLength);
                    }
                }
                // Prefer chunked over Content-Length when both present.
                if (isChunked) contentLength = 0;

                ParsedRequest req = new ParsedRequest();
                req.HeaderLines = lines;
                req.IsUpgrade = isUpgrade;
                req.IsChunked = isChunked;
                req.ContentLength = hasContentLength && !isChunked ? contentLength : 0;
                return req;
            }

            if (headBuf.Length >= 65536) throw new IOException("request header too large");
            int n = cs.Read(one, 0, 1);
            if (n <= 0)
            {
                if (headBuf.Length == 0) return null;
                throw new IOException("unexpected EOF in request headers");
            }
            headBuf.Write(one, 0, 1);
            // marker unused; we scan full buffer each time for simplicity/correctness
            marker = marker;
        }
    }

    static byte[] RewriteHeaders(string[] lines)
    {
        List<string> outLines = new List<string>();
        outLines.Add(lines[0]);
        bool hasCookie = false;
        for (int i = 1; i < lines.Length; i++)
        {
            string line = lines[i];
            if (string.IsNullOrEmpty(line)) continue;
            if (line.StartsWith("Host:", StringComparison.OrdinalIgnoreCase))
                outLines.Add("Host: " + BackendHost + ":" + AuthorityPort);
            else if (line.StartsWith("Origin:", StringComparison.OrdinalIgnoreCase))
                outLines.Add("Origin: http://" + BackendHost + ":" + AuthorityPort);
            else if (line.StartsWith("Cookie:", StringComparison.OrdinalIgnoreCase))
            {
                outLines.Add("Cookie: " + CookieName + "=" + CookieValue);
                hasCookie = true;
            }
            else
                outLines.Add(line);
        }
        if (!hasCookie) outLines.Add("Cookie: " + CookieName + "=" + CookieValue);
        return Encoding.ASCII.GetBytes(string.Join("\r\n", outLines.ToArray()) + "\r\n\r\n");
    }

    static byte[] ForwardFixedBody(NetworkStream cs, NetworkStream us, byte[] leftover, long contentLength)
    {
        long remaining = contentLength;
        if (leftover.Length > 0)
        {
            int take = (int)Math.Min(leftover.Length, remaining);
            us.Write(leftover, 0, take);
            remaining -= take;
            if (take < leftover.Length)
            {
                byte[] rest = new byte[leftover.Length - take];
                Array.Copy(leftover, take, rest, 0, rest.Length);
                return rest;
            }
            leftover = new byte[0];
        }
        byte[] tmp = new byte[16384];
        while (remaining > 0)
        {
            int n = cs.Read(tmp, 0, (int)Math.Min(tmp.Length, remaining));
            if (n <= 0) throw new IOException("unexpected EOF in request body");
            us.Write(tmp, 0, n);
            remaining -= n;
        }
        return new byte[0];
    }

    // Forward a chunked body verbatim (including chunk sizes and trailers) so backend receives valid chunked encoding.
    // Returns any bytes that belong to the next request after the terminating 0-chunk + trailers.
    static byte[] ForwardChunkedBody(NetworkStream cs, NetworkStream us, byte[] leftover)
    {
        MemoryStream buf = new MemoryStream();
        if (leftover.Length > 0) buf.Write(leftover, 0, leftover.Length);

        while (true)
        {
            // Need a full chunk-size line
            byte[] cur = buf.ToArray();
            int lineEnd = IndexOf(cur, Encoding.ASCII.GetBytes("\r\n"));
            while (lineEnd < 0)
            {
                byte[] tmp = new byte[4096];
                int n = cs.Read(tmp, 0, tmp.Length);
                if (n <= 0) throw new IOException("unexpected EOF in chunked body");
                buf.Write(tmp, 0, n);
                cur = buf.ToArray();
                lineEnd = IndexOf(cur, Encoding.ASCII.GetBytes("\r\n"));
            }

            string sizeLine = Encoding.ASCII.GetString(cur, 0, lineEnd);
            int semi = sizeLine.IndexOf(';');
            string hex = (semi >= 0 ? sizeLine.Substring(0, semi) : sizeLine).Trim();
            long size;
            try { size = Convert.ToInt64(hex, 16); }
            catch { throw new IOException("bad chunk size"); }

            // Need size bytes + CRLF after the size line. For size==0, also need trailer ending with CRLF CRLF.
            int need;
            if (size == 0)
            {
                // From start of size line through trailers: find \r\n\r\n after the 0-size CRLF
                // Minimal form: "0\r\n\r\n"
                int afterSizeLine = lineEnd + 2;
                // Search for terminator starting at afterSizeLine - 2 so "\r\n\r\n" works for empty trailers
                int term = IndexOfFrom(cur, Encoding.ASCII.GetBytes("\r\n\r\n"), lineEnd);
                while (term < 0)
                {
                    byte[] tmp = new byte[4096];
                    int n = cs.Read(tmp, 0, tmp.Length);
                    if (n <= 0) throw new IOException("unexpected EOF in chunked trailer");
                    buf.Write(tmp, 0, n);
                    cur = buf.ToArray();
                    term = IndexOfFrom(cur, Encoding.ASCII.GetBytes("\r\n\r\n"), lineEnd);
                }
                int end = term + 4;
                us.Write(cur, 0, end);
                byte[] rest = new byte[cur.Length - end];
                Array.Copy(cur, end, rest, 0, rest.Length);
                return rest;
            }
            else
            {
                need = lineEnd + 2 + (int)size + 2; // size line + data + CRLF
                while (cur.Length < need)
                {
                    byte[] tmp = new byte[16384];
                    int n = cs.Read(tmp, 0, tmp.Length);
                    if (n <= 0) throw new IOException("unexpected EOF in chunk data");
                    buf.Write(tmp, 0, n);
                    cur = buf.ToArray();
                }
                us.Write(cur, 0, need);
                // keep remainder in buf for next chunk
                byte[] rest = new byte[cur.Length - need];
                Array.Copy(cur, need, rest, 0, rest.Length);
                buf = new MemoryStream();
                if (rest.Length > 0) buf.Write(rest, 0, rest.Length);
            }
        }
    }

    static void Pump(Stream from, Stream to)
    {
        byte[] buf = new byte[16384];
        try
        {
            int n;
            while ((n = from.Read(buf, 0, buf.Length)) > 0)
            {
                to.Write(buf, 0, n);
                to.Flush();
            }
        }
        catch { }
    }

    static int IndexOf(byte[] arr, byte[] pat)
    {
        return IndexOfFrom(arr, pat, 0);
    }

    static int IndexOfFrom(byte[] arr, byte[] pat, int start)
    {
        for (int i = start; i + pat.Length <= arr.Length; i++)
        {
            bool ok = true;
            for (int j = 0; j < pat.Length; j++)
                if (arr[i + j] != pat[j]) { ok = false; break; }
            if (ok) return i;
        }
        return -1;
    }

    static void Log(string path, string msg)
    {
        if (string.IsNullOrEmpty(path)) return;
        try { File.AppendAllText(path, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + msg + Environment.NewLine); }
        catch { }
    }
}
