using System;
using System.IO;
using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Collections.Generic;

class TestDesktop {
    static void Check(bool condition) { if (!condition) throw new Exception("Tracker assertion failed"); }
    static string Read(BinaryReader reader,int op) {
        Check(reader.ReadInt32()==op);
        return Encoding.UTF8.GetString(reader.ReadBytes(reader.ReadInt32()));
    }
    static void Send(BinaryWriter writer,int op,string value) {
        var bytes=Encoding.UTF8.GetBytes(value);
        writer.Write(op);writer.Write(bytes.Length);writer.Write(bytes);writer.Flush();
    }
    static void Main() {
        var prefix="norrfood-test-"+Guid.NewGuid().ToString();
        using (var server=new NamedPipeServerStream(prefix+"0",PipeDirection.InOut,1,PipeTransmissionMode.Byte,PipeOptions.Asynchronous))
        using (var presence=new Presence(prefix)) {
            var wait=server.BeginWaitForConnection(null,null);
            var frame=new Snapshot { game="ETS2",status="Delivering",route="Berlin to Paris",cargo="Logs",speed=85 };
            presence.Set(frame,false,false);
            Check(!wait.AsyncWaitHandle.WaitOne(600));
            presence.Set(frame,true,false);
            Check(wait.AsyncWaitHandle.WaitOne(5000));
            server.EndWaitForConnection(wait);
            var reader=new BinaryReader(server);
            var writer=new BinaryWriter(server);
            Check(Read(reader,0).Contains(Presence.AppId));
            Send(writer,1,"{\"evt\":\"READY\"}");
            var msg=Read(reader,1);
            Check(msg.Contains("SET_ACTIVITY") && msg.Contains("ETS2") && !msg.Contains("Berlin") && !msg.Contains("Logs"));
            var request=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(msg);
            Send(writer,1,"{\"evt\":null,\"nonce\":\""+request["nonce"]+"\"}");
            Check(SpinWait.SpinUntil(()=>presence.Status=="Activity sent to Discord",3000));
            Send(writer,3,"ping");
            Check(Read(reader,4)=="ping");
            presence.Set(frame,true,true);
            var detail=Read(reader,1);
            Check(detail.Contains("Berlin to Paris") && detail.Contains("Logs"));
            frame.game="ATS";frame.status="Free roaming";
            presence.Set(frame,true,true);
            var free=Read(reader,1);
            Check(free.Contains("ATS") && free.Contains("Free roaming") && !free.Contains("Logs"));
            presence.Set(null,false,false);
            Check(Read(reader,1).Contains("\"activity\":null"));
        }
        byte[] bytes=Encoding.UTF8.GetBytes("abc");
        Check(Desktop.Verified(bytes,"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
        Check(!Desktop.Verified(bytes,"bad"));
        Console.WriteLine("PASS: Discord opt-in, handshake, ACK, ping, route consent, game change, clearing, update integrity.");
    }
}
