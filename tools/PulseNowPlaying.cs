using System;
using System.Collections.Concurrent;
using System.IO;
using System.Text;
using System.Threading;
using Windows.Media.Control;
using Windows.Storage.Streams;

// Now-playing helper for Weyv.
//
// Reads the System Media Transport Controls session — the same source the
// Windows volume flyout uses — so it reports whatever is playing, whether that
// is Spotify, a YouTube tab, VLC or anything else that registers a session.
//
// Writes one JSON object per line to stdout whenever the state changes.
// Album art is base64-encoded and only re-sent when the track itself changes,
// since it is by far the largest part of the payload.
//
// The playback position goes out on a line of its own,
// {"timeline":true,"position":ms,"duration":ms,"updated":unixMs}, so the
// lyrics can follow the song without the art being re-sent each time the
// player reports where it is. `position` was true at `updated`; readers add
// the time since then while the track is playing.
//
// Reads commands from stdin, one per line: play-pause, next, previous. They
// are run on the polling thread, because the session objects are thread-affine.

class PulseNowPlaying
{
    // How soon a new track, a seek or a pause is noticed. The lyrics follow
    // this, so it is kept short; a poll is a few small calls.
    const int PollMs = 500;
    const int SliceMs = 50;

    static readonly ConcurrentQueue<string> commands = new ConcurrentQueue<string>();

    static string lastPayload = "";
    static string lastTitle = "";
    static string lastArtist = "";
    static string lastAlbum = "";
    static string lastArt = "";
    static string lastTimeline = "";

    // How many polls after a track change the cover is read again (~10s).
    const int ArtRechecks = 20;
    static int artChecks = 0;

    static string Escape(string value)
    {
        if (string.IsNullOrEmpty(value)) return "";
        StringBuilder sb = new StringBuilder(value.Length + 8);
        foreach (char c in value)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
                    else sb.Append(c);
                    break;
            }
        }
        return sb.ToString();
    }

    /// <summary>Turn the session's thumbnail into a base64 data payload.</summary>
    static string ReadArt(GlobalSystemMediaTransportControlsSessionMediaProperties props)
    {
        if (props.Thumbnail == null) return "";
        try
        {
            using (IRandomAccessStreamWithContentType stream = props.Thumbnail.OpenReadAsync().GetAwaiter().GetResult())
            {
                if (stream.Size == 0 || stream.Size > 6 * 1024 * 1024) return "";
                DataReader reader = new DataReader(stream.GetInputStreamAt(0));
                reader.LoadAsync((uint)stream.Size).GetAwaiter().GetResult();
                byte[] bytes = new byte[stream.Size];
                reader.ReadBytes(bytes);

                string type = string.IsNullOrEmpty(stream.ContentType) ? "image/jpeg" : stream.ContentType;
                return "data:" + type + ";base64," + Convert.ToBase64String(bytes);
            }
        }
        catch
        {
            // Some sources advertise a thumbnail they cannot actually produce.
            return "";
        }
    }

    /// <summary>Prefer whatever is actually playing over whatever is merely current.</summary>
    static GlobalSystemMediaTransportControlsSession PickSession(
        GlobalSystemMediaTransportControlsSessionManager manager)
    {
        GlobalSystemMediaTransportControlsSession current = manager.GetCurrentSession();
        if (current != null)
        {
            GlobalSystemMediaTransportControlsSessionPlaybackInfo info = current.GetPlaybackInfo();
            if (info != null && info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
            {
                return current;
            }
        }

        foreach (GlobalSystemMediaTransportControlsSession session in manager.GetSessions())
        {
            GlobalSystemMediaTransportControlsSessionPlaybackInfo info = session.GetPlaybackInfo();
            if (info != null && info.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
            {
                return session;
            }
        }
        return current;
    }

    /// <summary>Strip the packaged-app noise off an AppUserModelId.</summary>
    static string FriendlyApp(string appId)
    {
        if (string.IsNullOrEmpty(appId)) return "";
        int bang = appId.IndexOf('!');
        string name = bang >= 0 ? appId.Substring(bang + 1) : appId;
        if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
        {
            name = name.Substring(0, name.Length - 4);
        }
        return name;
    }

    static void WriteLine(Stream output, string payload)
    {
        byte[] line = Encoding.UTF8.GetBytes(payload + "\n");
        output.Write(line, 0, line.Length);
        output.Flush();
    }

    /// <summary>Where the player says it is, or "" when it doesn't say.</summary>
    static string ReadTimeline(GlobalSystemMediaTransportControlsSession session)
    {
        try
        {
            GlobalSystemMediaTransportControlsSessionTimelineProperties timeline = session.GetTimelineProperties();
            if (timeline == null) return "";
            long duration = (long)(timeline.EndTime - timeline.StartTime).TotalMilliseconds;
            if (duration <= 0) return "";
            long position = (long)(timeline.Position - timeline.StartTime).TotalMilliseconds;
            long updated = timeline.LastUpdatedTime.ToUnixTimeMilliseconds();
            return "{\"timeline\":true"
                + ",\"position\":" + position
                + ",\"duration\":" + duration
                + ",\"updated\":" + updated + "}";
        }
        catch
        {
            return "";
        }
    }

    static void Poll(GlobalSystemMediaTransportControlsSessionManager manager, Stream output)
    {
        string payload;
        string timeline = "";

        GlobalSystemMediaTransportControlsSession session = PickSession(manager);
        if (session == null)
        {
            payload = "{\"playing\":false}";
            lastTitle = "";
            lastArtist = "";
            lastAlbum = "";
            lastArt = "";
        }
        else
        {
            GlobalSystemMediaTransportControlsSessionMediaProperties props =
                session.TryGetMediaPropertiesAsync().GetAwaiter().GetResult();
            GlobalSystemMediaTransportControlsSessionPlaybackInfo info = session.GetPlaybackInfo();

            string title = props == null ? "" : (props.Title == null ? "" : props.Title);
            string artist = props == null ? "" : (props.Artist == null ? "" : props.Artist);
            string album = props == null ? "" : (props.AlbumTitle == null ? "" : props.AlbumTitle);
            string status = info == null ? "Unknown" : info.PlaybackStatus.ToString();
            string app = FriendlyApp(session.SourceAppUserModelId);

            if (title.Length == 0 && artist.Length == 0)
            {
                payload = "{\"playing\":false}";
                lastTitle = "";
                lastArtist = "";
                lastAlbum = "";
                lastArt = "";
            }
            else
            {
                bool sameTrack = title == lastTitle && artist == lastArtist && album == lastAlbum;
                // Some players (Apple Music for one) announce the track first
                // and attach its cover a moment later, so a track that has no
                // art yet is asked again on every poll until it has.
                //
                // The cover it has at that first moment can also still be the
                // previous track's, so for a few polls after a change the
                // cover is read again and replaced if it turns out different.
                if (!sameTrack)
                {
                    lastArt = props == null ? "" : ReadArt(props);
                    lastTitle = title;
                    lastArtist = artist;
                    lastAlbum = album;
                    artChecks = ArtRechecks;
                }
                else if (lastArt.Length == 0 || artChecks > 0)
                {
                    if (artChecks > 0) artChecks--;
                    string art = props == null ? "" : ReadArt(props);
                    // A cover that has been shown is never taken away again.
                    if (art.Length > 0) lastArt = art;
                }

                payload = "{\"playing\":true"
                    + ",\"title\":\"" + Escape(title) + "\""
                    + ",\"artist\":\"" + Escape(artist) + "\""
                    + ",\"album\":\"" + Escape(album) + "\""
                    + ",\"app\":\"" + Escape(app) + "\""
                    + ",\"status\":\"" + Escape(status) + "\""
                    + ",\"art\":\"" + lastArt + "\"}";
                timeline = ReadTimeline(session);
            }
        }

        if (payload != lastPayload)
        {
            lastPayload = payload;
            // A new track always gets its position too, even an unchanged one.
            lastTimeline = "";
            WriteLine(output, payload);
        }

        if (timeline.Length > 0 && timeline != lastTimeline)
        {
            lastTimeline = timeline;
            WriteLine(output, timeline);
        }
    }

    /// <summary>Queue stdin lines for the polling thread; stdin closing just ends the reader.</summary>
    static void ReadCommands()
    {
        try
        {
            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                line = line.Trim();
                if (line.Length > 0) commands.Enqueue(line);
            }
        }
        catch
        {
            // stdin gone: commands simply stop arriving.
        }
    }

    static void RunCommand(GlobalSystemMediaTransportControlsSessionManager manager, string command)
    {
        GlobalSystemMediaTransportControlsSession session = PickSession(manager);
        if (session == null) return;
        switch (command)
        {
            case "play-pause": session.TryTogglePlayPauseAsync().GetAwaiter().GetResult(); break;
            case "next": session.TrySkipNextAsync().GetAwaiter().GetResult(); break;
            case "previous": session.TrySkipPreviousAsync().GetAwaiter().GetResult(); break;
            default: Console.Error.WriteLine("unknown command: " + command); break;
        }
    }

    static void Run()
    {
        Stream output = Console.OpenStandardOutput();
        GlobalSystemMediaTransportControlsSessionManager manager =
            GlobalSystemMediaTransportControlsSessionManager.RequestAsync().GetAwaiter().GetResult();

        Console.Error.WriteLine("watching media sessions");

        Thread reader = new Thread(ReadCommands);
        reader.IsBackground = true;
        reader.Start();

        while (true)
        {
            try
            {
                string command;
                bool ran = false;
                while (commands.TryDequeue(out command))
                {
                    RunCommand(manager, command);
                    ran = true;
                }
                // Give the player a moment to act on it before reading back.
                if (ran) Thread.Sleep(150);
                Poll(manager, output);
            }
            catch (IOException)
            {
                return; // stdout closed: the widget exited
            }
            catch (Exception error)
            {
                Console.Error.WriteLine(error.Message);
            }
            // Sleep in slices so a queued command runs right away.
            for (int waited = 0; waited < PollMs && commands.IsEmpty; waited += SliceMs)
            {
                Thread.Sleep(SliceMs);
            }
        }
    }

    [MTAThread]
    static int Main(string[] args)
    {
        try
        {
            Run();
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 2;
        }
    }
}
