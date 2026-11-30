param(
  [Parameter(Mandatory = $true)]
  [string]$Port,
  [int]$BaudRate = 115200
)

$ErrorActionPreference = 'Stop'

$code = @"
using System;
using System.IO;
using System.IO.Ports;
using System.Text;
using System.Threading;

public static class XiaoSerialBridge {
    private static readonly object OutLock = new object();
    private static volatile bool _running = true;

    private static string Escape(string s) {
        if (s == null) return "";
        var sb = new StringBuilder(s.Length + 8);
        foreach (char c in s) {
            switch (c) {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\r': sb.Append("\\r"); break;
                case '\n': sb.Append("\\n"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 32) sb.AppendFormat("\\u{0:x4}", (int)c);
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    private static void Emit(string type, string payloadKey, string payloadValue) {
        lock (OutLock) {
            Console.Out.WriteLine("{\"type\":\"" + type + "\",\"" + payloadKey + "\":\"" + Escape(payloadValue) + "\"}");
            Console.Out.Flush();
        }
    }

    public static int Run(string portName, int baudRate) {
        SerialPort sp = null;
        try {
            sp = new SerialPort(portName, baudRate, Parity.None, 8, StopBits.One);
            sp.Encoding = Encoding.ASCII;
            sp.NewLine = "\n";
            sp.DtrEnable = true;
            sp.RtsEnable = true;
            sp.ReadTimeout = 50;
            sp.WriteTimeout = 2000;
            sp.Open();
            sp.DiscardInBuffer();
            sp.DiscardOutBuffer();

            Emit("open", "port", portName);

            var readThread = new Thread(() => {
                var buf = new StringBuilder();
                var raw = new byte[256];
                while (_running) {
                    try {
                        int n = sp.Read(raw, 0, raw.Length);
                        if (n <= 0) continue;
                        for (int i = 0; i < n; i++) {
                            char ch = (char)raw[i];
                            if (ch == '\n') {
                                string line = buf.ToString().Trim();
                                buf.Length = 0;
                                if (line.Length > 0) Emit("rx", "line", line);
                            } else if (ch != '\r') {
                                if (buf.Length < 1024) buf.Append(ch);
                            }
                        }
                    } catch (TimeoutException) {
                        continue;
                    } catch (Exception ex) {
                        if (_running) {
                            Emit("error", "message", ex.Message);
                            _running = false;
                        }
                        break;
                    }
                }
            });
            readThread.IsBackground = true;
            readThread.Start();

            string cmd;
            while (_running && (cmd = Console.In.ReadLine()) != null) {
                string trimmed = cmd.Trim();
                if (trimmed.Length == 0) continue;
                if (trimmed == "__CLOSE__") {
                    try { sp.Write("STOP\n"); } catch {}
                    break;
                }
                if (trimmed == "__CLOSE_NOW__") {
                    break;
                }
                try {
                    sp.Write(trimmed + "\n");
                } catch (Exception ex) {
                    Emit("error", "message", ex.Message);
                    break;
                }
            }

            _running = false;
            readThread.Join(200);
            try { sp.DtrEnable = false; } catch {}
            try { if (sp.IsOpen) sp.Close(); } catch {}
            Emit("closed", "reason", "closed");
            return 0;
        } catch (Exception ex) {
            Emit("error", "message", ex.Message);
            return 1;
        } finally {
            _running = false;
            if (sp != null) {
                try { sp.DtrEnable = false; } catch {}
                try { if (sp.IsOpen) sp.Close(); } catch {}
                try { sp.Dispose(); } catch {}
            }
        }
    }
}
"@

Add-Type -TypeDefinition $code -ReferencedAssemblies 'System.dll'
[Environment]::Exit([XiaoSerialBridge]::Run($Port, $BaudRate))
