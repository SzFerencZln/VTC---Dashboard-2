using System;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

public class Snapshot {
    public string game, status, connection, route, cargo;
    public int queued, speed;
    public bool map;
}

// Discord desktop RPC. No OAuth, bot token, user account data or remote API.
public sealed class Presence : IDisposable {
    public const string AppId = "1581691054267048170";
    readonly string prefix;
    readonly int pid = Process.GetCurrentProcess().Id;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    volatile string desired;
    volatile bool closed;
    volatile string message = "Off";
    public string Status { get { return message; } }
    public Presence(string pipePrefix = "discord-ipc-") {
        prefix = pipePrefix;
        Task.Run((Func<Task>)Run);
    }

    static string Limit(string text) {
        if (String.IsNullOrEmpty(text)) return "On delivery";
        while (Encoding.UTF8.GetByteCount(text)>124) text=text.Substring(0,text.Length-1);
        return text.TrimEnd();
    }
    public void Set(Snapshot frame, bool enabled, bool details) {
        if (!enabled || frame==null || (frame.game!="ETS2" && frame.game!="ATS")) {
            desired=null;
            message=enabled ? "Waiting for a game" : "Off";
            return;
        }
        bool job=details && frame.status=="Delivering";
        var activity=new {
            details=Limit(frame.game+" | "+(job ? frame.route : frame.status)),
            state=job ? Limit("Cargo: "+frame.cargo) : "NorrFood Express"
        };
        desired=new JavaScriptSerializer().Serialize(activity);
    }

    static async Task Send(Stream pipe,int opcode,byte[] body) {
        byte[] packet=new byte[8+body.Length];
        BitConverter.GetBytes(opcode).CopyTo(packet,0);
        BitConverter.GetBytes(body.Length).CopyTo(packet,4);
        body.CopyTo(packet,8);
        await pipe.WriteAsync(packet,0,packet.Length);
    }
    static async Task<byte[]> Read(Stream pipe,int count) {
        if (count<0 || count>1024*1024) throw new InvalidDataException();
        var bytes=new byte[count];
        for (int n=0;n<count;) {
            int read=await pipe.ReadAsync(bytes,n,count-n);
            if (read==0) throw new EndOfStreamException();
            n+=read;
        }
        return bytes;
    }
    static async Task<Tuple<int,byte[]>> Receive(Stream pipe) {
        var header=await Read(pipe,8);
        return Tuple.Create(BitConverter.ToInt32(header,0),await Read(pipe,BitConverter.ToInt32(header,4)));
    }
    sealed class Reply { public string evt {get;set;} public string nonce {get;set;} }
    async Task Session(Stream pipe) {
        await Send(pipe,0,Encoding.UTF8.GetBytes(json.Serialize(new {v=1,client_id=AppId})));
        bool ready=false;
        string sent=null,nonce=null;
        var deadline=DateTime.UtcNow.AddSeconds(10);
        var packet=Receive(pipe);
        while (!closed && desired!=null) {
            if (packet.IsCompleted) {
                var response=await packet;
                if (response.Item1==2) throw new InvalidDataException();
                if (response.Item1==3) await Send(pipe,4,response.Item2);
                if (response.Item1==1) {
                    var r=json.Deserialize<Reply>(Encoding.UTF8.GetString(response.Item2));
                    if (r.evt=="ERROR") throw new InvalidDataException();
                    if (r.evt=="READY") ready=true;
                    if (nonce!=null && r.nonce==nonce) {
                        message="Activity sent to Discord";
                        nonce=null;
                    }
                }
                packet=Receive(pipe);
            }
            if ((!ready || nonce!=null) && DateTime.UtcNow>deadline) throw new TimeoutException();
            var next=desired;
            if (ready && next!=null && next!=sent) {
                nonce=Guid.NewGuid().ToString("N");
                var cmd=new {cmd="SET_ACTIVITY",args=new {pid=pid,activity=json.DeserializeObject(next)},nonce=nonce};
                await Send(pipe,1,Encoding.UTF8.GetBytes(json.Serialize(cmd)));
                sent=next;
                deadline=DateTime.UtcNow.AddSeconds(10);
            }
            await Task.WhenAny(packet,Task.Delay(300));
        }
        if (ready) {
            var clear=new {cmd="SET_ACTIVITY",args=new {pid=pid,activity=(object)null},nonce=Guid.NewGuid().ToString("N")};
            await Send(pipe,1,Encoding.UTF8.GetBytes(json.Serialize(clear)));
        }
    }

    async Task Run() {
        while (!closed) {
            if (desired==null) { await Task.Delay(350); continue; }
            message="Waiting for Discord desktop";
            for (int i=0;i<10 && desired!=null && !closed;i++) {
                using (var pipe=new NamedPipeClientStream(".",prefix+i,PipeDirection.InOut,PipeOptions.Asynchronous,
                    System.Security.Principal.TokenImpersonationLevel.Identification)) {
                    try {
                        pipe.Connect(75);
                        await Session(pipe);
                        break;
                    } catch (Exception) {
                        if (desired!=null && pipe.IsConnected) message="Discord unavailable - retrying";
                    }
                }
            }
            for (int i=0;i<20 && desired!=null && !closed;i++) await Task.Delay(250);
        }
    }
    public void Dispose() { desired=null; closed=true; }
}
