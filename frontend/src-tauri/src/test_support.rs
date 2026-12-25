// Fakes for the tests: small servers on 127.0.0.1 that stand in for SimpleLogin and for a mail server. Nothing in here
// reaches a real service, and the tests never need the network. This module is compiled for tests only.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

/// One HTTP request as the fake server received it.
#[derive(Debug)]
pub struct CapturedRequest {
    pub method: String,
    pub path: String,
    // Header names are lower case.
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl CapturedRequest {
    /// The value of a header. The name is matched without regard to case.
    pub fn header(&self, name: &str) -> Option<&str> {
        let name = name.to_ascii_lowercase();
        self.headers.iter().find(|(key, _)| *key == name).map(|(_, value)| value.as_str())
    }
}

/// A one-shot HTTP server. `requests` yields the request it got. Dropping it frees the thread if no request ever came.
pub struct FakeHttp {
    pub base_url: String,
    pub requests: Receiver<CapturedRequest>,
    addr: SocketAddr,
}

impl Drop for FakeHttp {
    fn drop(&mut self) {
        // A connection wakes the server thread if it is still waiting, so it ends instead of living to the end of the run.
        let _ = TcpStream::connect(self.addr);
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|window| window == needle)
}

// Reads one request: the head up to the blank line, then as many body bytes as Content-Length says.
fn read_request(stream: &mut TcpStream) -> Option<CapturedRequest> {
    let mut data = Vec::new();
    let mut chunk = [0u8; 2048];
    let head_end = loop {
        if let Some(at) = find(&data, b"\r\n\r\n") {
            break at;
        }
        let count = stream.read(&mut chunk).ok()?;
        if count == 0 {
            return None;
        }
        data.extend_from_slice(&chunk[..count]);
    };
    let head = String::from_utf8_lossy(&data[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let mut request_line = lines.next()?.split_whitespace();
    let method = request_line.next()?.to_string();
    let path = request_line.next()?.to_string();
    let headers: Vec<(String, String)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(key, value)| (key.trim().to_ascii_lowercase(), value.trim().to_string()))
        .collect();
    let length: usize = headers
        .iter()
        .find(|(key, _)| key == "content-length")
        .and_then(|(_, value)| value.parse().ok())
        .unwrap_or(0);
    let mut body = data[head_end + 4..].to_vec();
    while body.len() < length {
        let count = stream.read(&mut chunk).ok()?;
        if count == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..count]);
    }
    Some(CapturedRequest {
        method,
        path,
        headers,
        body: String::from_utf8_lossy(&body).to_string(),
    })
}

/// Starts a server that answers the first request with `status` and a JSON `body`, and then stops.
pub fn fake_http(status: u16, body: &str) -> FakeHttp {
    let listener = TcpListener::bind("127.0.0.1:0").expect("a free local port");
    let addr = listener.local_addr().expect("the address of the listener");
    let (sender, requests) = mpsc::channel();
    let body = body.to_string();
    thread::spawn(move || {
        let Ok((mut stream, _)) = listener.accept() else { return };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        if let Some(request) = read_request(&mut stream) {
            let _ = sender.send(request);
            let reason = match status {
                200 => "OK",
                201 => "Created",
                400 => "Bad Request",
                401 => "Unauthorized",
                429 => "Too Many Requests",
                _ => "Status",
            };
            let response = format!(
                "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
        }
    });
    FakeHttp {
        base_url: format!("http://{addr}"),
        requests,
        addr,
    }
}

/// One message as the fake mail server received it.
#[derive(Debug)]
pub struct Delivery {
    pub mail_from: String,
    pub rcpt_to: Vec<String>,
    // The message itself, without the dot-stuffing and without the closing dot.
    pub data: String,
}

/// A one-shot mail server that takes a single message and says goodbye.
pub struct FakeSmtp {
    pub port: u16,
    pub received: Receiver<Delivery>,
    addr: SocketAddr,
}

impl Drop for FakeSmtp {
    fn drop(&mut self) {
        let _ = TcpStream::connect(self.addr);
    }
}

// The address between the angle brackets in "MAIL FROM:<a@b>" or "RCPT TO:<a@b> SIZE=1".
fn between_brackets(line: &str) -> String {
    match (line.find('<'), line.find('>')) {
        (Some(open), Some(close)) if open < close => line[open + 1..close].to_string(),
        _ => String::new(),
    }
}

/// Starts a server that speaks just enough SMTP for one message: greeting, EHLO, MAIL, RCPT, DATA and QUIT.
pub fn fake_smtp() -> FakeSmtp {
    let listener = TcpListener::bind("127.0.0.1:0").expect("a free local port");
    let addr = listener.local_addr().expect("the address of the listener");
    let (sender, received) = mpsc::channel();
    thread::spawn(move || {
        let Ok((stream, _)) = listener.accept() else { return };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
        let Ok(mut writer) = stream.try_clone() else { return };
        let mut reader = BufReader::new(stream);
        let _ = writer.write_all(b"220 fake.example.org ESMTP ready\r\n");
        let (mut mail_from, mut rcpt_to) = (String::new(), Vec::new());
        let mut line = String::new();
        loop {
            line.clear();
            if reader.read_line(&mut line).unwrap_or(0) == 0 {
                return;
            }
            let command = line.trim_end().to_ascii_uppercase();
            let reply: &[u8] = if command.starts_with("EHLO") || command.starts_with("HELO") {
                b"250 fake.example.org\r\n"
            } else if command.starts_with("MAIL FROM:") {
                mail_from = between_brackets(&line);
                b"250 OK\r\n"
            } else if command.starts_with("RCPT TO:") {
                rcpt_to.push(between_brackets(&line));
                b"250 OK\r\n"
            } else if command == "DATA" {
                let _ = writer.write_all(b"354 Go ahead\r\n");
                let mut data = String::new();
                loop {
                    line.clear();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 {
                        return;
                    }
                    if line == ".\r\n" {
                        break;
                    }
                    // A line that starts with a dot has an extra one in front of it on the wire.
                    data.push_str(line.strip_prefix('.').filter(|rest| rest.starts_with('.')).unwrap_or(&line));
                }
                let _ = sender.send(Delivery {
                    mail_from: mail_from.clone(),
                    rcpt_to: rcpt_to.clone(),
                    data,
                });
                b"250 OK queued\r\n"
            } else if command == "QUIT" {
                let _ = writer.write_all(b"221 Bye\r\n");
                return;
            } else {
                b"250 OK\r\n"
            };
            let _ = writer.write_all(reply);
        }
    });
    FakeSmtp {
        port: addr.port(),
        received,
        addr,
    }
}

/// An IMAP server that is only a script, for the move tests. It answers each command with the reply for its keyword, and
/// it keeps the text of every command in the list that `new` returns, so a test can check exactly what was sent. It is
/// never reached over a network.
pub struct ScriptedImap {
    capabilities: Vec<String>,
    folders: Vec<(String, String)>,
    uid_validity: u32,
    replies: VecDeque<u8>,
    line: Vec<u8>,
    commands: Arc<Mutex<Vec<String>>>,
}

impl ScriptedImap {
    /// A server that reports these capabilities and these folders. Each folder is a name and its special-use role, which
    /// may be empty. The folder it selects reports `uid_validity`.
    pub fn new(capabilities: &[&str], folders: &[(&str, &str)], uid_validity: u32) -> (Self, Arc<Mutex<Vec<String>>>) {
        let commands = Arc::new(Mutex::new(Vec::new()));
        let server = ScriptedImap {
            capabilities: capabilities.iter().map(|c| c.to_string()).collect(),
            folders: folders.iter().map(|(name, role)| (name.to_string(), role.to_string())).collect(),
            uid_validity,
            replies: b"* OK Scripted server ready\r\n".iter().copied().collect(),
            line: Vec::new(),
            commands: Arc::clone(&commands),
        };
        (server, commands)
    }

    fn answer(&mut self, line: &str) {
        let (tag, command) = line.split_once(' ').unwrap_or((line, ""));
        self.commands.lock().unwrap().push(command.to_string());
        let mut words = command.split(' ');
        let reply = match words.next().unwrap_or("").to_ascii_uppercase().as_str() {
            "LOGIN" => tagged(tag, "LOGIN completed"),
            "CAPABILITY" => format!("* CAPABILITY {}\r\n{}", self.capabilities.join(" "), tagged(tag, "CAPABILITY completed")),
            "LIST" => {
                let mut listing = String::new();
                for (name, role) in &self.folders {
                    let attributes = if role.is_empty() { String::new() } else { format!("\\{}", role) };
                    listing.push_str(&format!("* LIST ({}) \"/\" \"{}\"\r\n", attributes, name));
                }
                listing + &tagged(tag, "LIST completed")
            }
            "SELECT" | "EXAMINE" => format!(
                "* 3 EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY {}] UIDs valid\r\n* FLAGS (\\Seen \\Deleted)\r\n{}",
                self.uid_validity,
                tagged(tag, "[READ-WRITE] SELECT completed")
            ),
            "UID" => match words.next().unwrap_or("").to_ascii_uppercase().as_str() {
                "FETCH" => {
                    let data = "From: sam@example.org\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; boundary=b\r\n\r\n--b\r\nContent-Type: text/html\r\n\r\n<img src=\"cid:logo\">\r\n--b\r\nContent-Type: image/png\r\nContent-ID: <logo>\r\nContent-Transfer-Encoding: base64\r\n\r\naGVsbG8=\r\n--b--\r\n";
                    format!("* 2 FETCH (UID 5 BODY[] {{{}}}\r\n{})\r\n{}", data.len(), data, tagged(tag, "UID FETCH completed"))
                }
                "STORE" => format!("* 2 FETCH (UID 5 FLAGS (\\Seen \\Deleted))\r\n{}", tagged(tag, "UID STORE completed")),
                "EXPUNGE" => format!("* 2 EXPUNGE\r\n{}", tagged(tag, "UID EXPUNGE completed")),
                _ => tagged(tag, "UID command completed"),
            },
            "EXPUNGE" => format!("* 2 EXPUNGE\r\n{}", tagged(tag, "EXPUNGE completed")),
            "LOGOUT" => format!("* BYE Logging out\r\n{}", tagged(tag, "LOGOUT completed")),
            _ => format!("{} BAD command not scripted\r\n", tag),
        };
        self.replies.extend(reply.bytes());
    }
}

fn tagged(tag: &str, text: &str) -> String {
    format!("{} OK {}\r\n", tag, text)
}

impl Read for ScriptedImap {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let count = buf.len().min(self.replies.len());
        for slot in buf.iter_mut().take(count) {
            *slot = self.replies.pop_front().unwrap_or(0);
        }
        Ok(count)
    }
}

impl Write for ScriptedImap {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        for &byte in buf {
            self.line.push(byte);
            if byte == b'\n' {
                let line = String::from_utf8_lossy(&self.line).trim_end().to_string();
                self.line.clear();
                self.answer(&line);
            }
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}
