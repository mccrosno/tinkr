//! Map tiles for the `map` reply card (src/chat/blocks/mapCard.ts, docs/card-templates.md
//! section 8). The webview can't load them itself: tile servers refuse its requests, which
//! carry no referrer. So Tinkr fetches them here, by OpenStreetMap's tile usage policy
//! (https://operations.osmfoundation.org/policies/tiles/): a User-Agent naming Tinkr and
//! nothing about the user, tiles kept as long as the server says (or 7 days), and only a
//! couple of requests at once.
//!
//! This is deliberately not a general fetch. It takes a tile address with `{z}`, `{x}` and
//! `{y}` and three numbers, and gives back only a PNG, JPEG or WebP picture of limited size.
//! It never reaches this computer or the local network: names are checked after they are
//! looked up (the connection uses exactly the addresses checked), and redirects must stay
//! on the same site over https. The card asks the user before it calls this at all.

use std::collections::VecDeque;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::{Url, header};
use tauri::{AppHandle, Manager};

const USER_AGENT: &str = concat!("Tinkr/", env!("CARGO_PKG_VERSION"), " (desktop app; map card)");
const MAX_TILE_BYTES: usize = 1024 * 1024;
const MAX_ADDRESS: usize = 500;
const MAX_ZOOM: u32 = 19;
const MAX_REDIRECTS: usize = 3;
/// OpenStreetMap asks for no more than two connections at a time.
const AT_ONCE: usize = 2;
/// A guard against something asking far more than a person looking at maps would.
const PER_MINUTE: usize = 300;
const WEEK: u64 = 7 * 24 * 60 * 60;
/// Longest a tile is kept, whatever the server says.
const MAX_KEEP: u64 = 30 * 24 * 60 * 60;
const MAX_CACHED: usize = 4000;

/// What kind of picture a tile is. Its number is the first byte sent to the webview.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Png = 0,
    Jpeg = 1,
    Webp = 2,
}

impl Kind {
    fn from_type(content_type: &str) -> Option<Kind> {
        // "image/png; charset=..." is the same type.
        match content_type.split(';').next()?.trim().to_ascii_lowercase().as_str() {
            "image/png" => Some(Kind::Png),
            "image/jpeg" | "image/jpg" => Some(Kind::Jpeg),
            "image/webp" => Some(Kind::Webp),
            _ => None,
        }
    }

    /// What the bytes themselves say, so a page called a picture can't pass as one.
    fn sniff(bytes: &[u8]) -> Option<Kind> {
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Kind::Png)
        } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
            Some(Kind::Jpeg)
        } else if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Some(Kind::Webp)
        } else {
            None
        }
    }

    fn from_byte(byte: u8) -> Option<Kind> {
        [Kind::Png, Kind::Jpeg, Kind::Webp].into_iter().find(|k| *k as u8 == byte)
    }
}

/// May Tinkr connect to this address? Only to the public internet: not this computer, the
/// local network, or addresses kept for special uses (some of which lead back to those).
pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(a == 0                                   // "this network"
        || a == 10                             // private
        || a == 127                            // this computer
        || (a == 100 && (64..128).contains(&b)) // shared by an internet provider's customers
        || (a == 169 && b == 254)              // link-local, including cloud metadata
        || (a == 172 && (16..32).contains(&b)) // private
        || (a == 192 && b == 0 && c == 0)      // protocol assignments
        || (a == 192 && b == 0 && c == 2)      // documentation
        || (a == 192 && b == 88 && c == 99)    // 6to4 relays
        || (a == 192 && b == 168)              // private
        || (a == 198 && (b == 18 || b == 19))  // benchmarking
        || (a == 198 && b == 51 && c == 100)   // documentation
        || (a == 203 && b == 0 && c == 113)    // documentation
        || a >= 224) // multicast, reserved and broadcast
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    // Addresses with an IPv4 one inside are judged by that one.
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    if s[0] == 0x64 && s[1] == 0xff9b && s[2..6] == [0, 0, 0, 0] {
        return is_public_v4(Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8));
    }
    if s[0] == 0x2002 {
        return is_public_v4(Ipv4Addr::new((s[1] >> 8) as u8, s[1] as u8, (s[2] >> 8) as u8, s[2] as u8));
    }
    !(s[..6] == [0, 0, 0, 0, 0, 0]            // unspecified, this computer, old IPv4-compatible
        || (s[0] & 0xfe00) == 0xfc00           // unique local (private)
        || (s[0] & 0xffc0) == 0xfe80           // link-local
        || (s[0] & 0xffc0) == 0xfec0           // old site-local
        || (s[0] & 0xff00) == 0xff00           // multicast
        || (s[0] == 0x2001 && s[1] == 0x0db8)  // documentation
        || (s[0] == 0x2001 && s[1] == 0))      // Teredo, which tunnels to IPv4
}

/// Names that only mean something on this computer or the local network.
fn is_local_name(host: &str) -> bool {
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    let local_ends = [".localhost", ".local", ".internal", ".lan", ".home", ".home.arpa", ".corp", ".intranet"];
    // A name without a dot is one the local network's resolver finishes.
    host == "localhost" || !host.contains('.') || local_ends.iter().any(|end| host.ends_with(end))
}

/// Is this a place tiles may come from: https on the usual port, no sign-in, and a site on
/// the public internet as far as can be told before looking the name up.
fn check_url(url: &Url) -> Result<(), String> {
    if url.scheme() != "https" {
        return Err("map tiles load only over https".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("a tile address can't hold a user name or password".into());
    }
    if url.port().is_some_and(|p| p != 443) {
        return Err("a tile address can't name a port".into());
    }
    // The parser has already turned spellings like "2130706433" or "0x7f.1" into 127.0.0.1.
    let host = url.host_str().unwrap_or_default();
    let public = match host.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>() {
        Ok(ip) => is_public_ip(ip),
        Err(_) => !host.is_empty() && !is_local_name(host),
    };
    if public { Ok(()) } else { Err("map tiles can't load from this computer or the local network".into()) }
}

/// The address of one tile: the template with `{z}`, `{x}` and `{y}` filled in, once each.
pub fn tile_url(template: &str, z: u32, x: u32, y: u32) -> Result<Url, String> {
    if template.len() > MAX_ADDRESS {
        return Err("the tile address is too long".into());
    }
    for part in ["{z}", "{x}", "{y}"] {
        if template.matches(part).count() != 1 {
            return Err(format!("the tile address needs {part} exactly once"));
        }
    }
    let filled = template.replace("{z}", &z.to_string()).replace("{x}", &x.to_string()).replace("{y}", &y.to_string());
    if filled.contains(['{', '}']) || filled.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("the tile address can only hold {z}, {x} and {y}".into());
    }
    if z > MAX_ZOOM || u64::from(x) >= 1u64 << z || u64::from(y) >= 1u64 << z {
        return Err(format!("there is no tile {z}/{x}/{y}"));
    }
    let url = Url::parse(&filled).map_err(|_| "the tile address isn't a web address".to_string())?;
    check_url(&url)?;
    Ok(url)
}

/// How long a tile may be kept, from the response's headers. `None` means not at all.
pub fn keep_for(cache_control: Option<&str>, expires: Option<&str>, date: Option<&str>) -> Option<u64> {
    if let Some(cc) = cache_control {
        let parts: Vec<String> = cc.split(',').map(|p| p.trim().to_ascii_lowercase()).collect();
        if parts.iter().any(|p| p == "no-store" || p == "no-cache") {
            return None;
        }
        if let Some(age) = parts.iter().find_map(|p| p.strip_prefix("max-age=")?.trim_matches('"').parse::<u64>().ok()) {
            return (age > 0).then_some(age.min(MAX_KEEP));
        }
    }
    if let Some(until) = expires.and_then(http_date) {
        // Against the server's own clock when it gives one, so a wrong clock here doesn't matter.
        let now = date.and_then(http_date).unwrap_or_else(unix_now);
        return (until > now).then(|| (until - now).min(MAX_KEEP));
    }
    Some(WEEK)
}

/// Seconds since 1970 from an HTTP date ("Sun, 06 Nov 1994 08:49:37 GMT").
pub fn http_date(text: &str) -> Option<u64> {
    let parts: Vec<&str> = text.split_whitespace().collect();
    let [_, day, month, year, time, zone] = parts.as_slice() else { return None };
    if *zone != "GMT" {
        return None;
    }
    let months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let month = months.iter().position(|m| m == month)? as i64 + 1;
    let (day, year): (i64, i64) = (day.parse().ok()?, year.parse().ok()?);
    let hms: Vec<i64> = time.split(':').map(|t| t.parse().ok()).collect::<Option<_>>()?;
    let [h, m, s] = hms.as_slice() else { return None };
    if !(1..=31).contains(&day) || year < 1970 || *h > 23 || *m > 59 || *s > 60 {
        return None;
    }
    // Days from 1970-01-01 to the date (Howard Hinnant's days_from_civil).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let days = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
    u64::try_from(days * 86400 + h * 3600 + m * 60 + s).ok()
}

fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Looks names up and refuses any that lead to this computer or the local network. The
/// connection is made to exactly the addresses returned, so a name can't be checked as one
/// address and then reached as another.
struct PublicOnly;

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let looked_up = tauri::async_runtime::spawn_blocking(move || (host.as_str(), 443).to_socket_addrs().map(|a| a.collect::<Vec<_>>()))
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| e.to_string())?;
            // Any private address among them refuses the lot: the order they're tried in isn't ours.
            if looked_up.is_empty() || looked_up.iter().any(|a| !is_public_ip(a.ip())) {
                return Err("map tiles can't load from this computer or the local network".into());
            }
            Ok::<reqwest::dns::Addrs, Box<dyn std::error::Error + Send + Sync>>(Box::new(looked_up.into_iter()))
        })
    }
}

fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .user_agent(USER_AGENT)
                .https_only(true)
                // A proxy would look the name up itself, past the check above.
                .no_proxy()
                .referer(false)
                .dns_resolver(Arc::new(PublicOnly))
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(15))
                .redirect(reqwest::redirect::Policy::custom(|attempt| {
                    let first = attempt.previous().first().and_then(|u| u.host_str()).map(str::to_string);
                    if attempt.previous().len() > MAX_REDIRECTS {
                        attempt.error("the tile server redirected too many times")
                    } else if attempt.url().host_str().map(str::to_string) != first {
                        attempt.error("the tile server redirected to another site")
                    } else if let Err(why) = check_url(attempt.url()) {
                        attempt.error(why)
                    } else {
                        attempt.follow()
                    }
                }))
                .build()
                .map_err(|e| format!("couldn't start fetching map tiles: {e}"))
        })
        .as_ref()
        .map_err(Clone::clone)
}

/// Two at a time across the app, and no more than `PER_MINUTE` a minute.
fn gate() -> &'static tokio::sync::Semaphore {
    static GATE: OnceLock<tokio::sync::Semaphore> = OnceLock::new();
    GATE.get_or_init(|| tokio::sync::Semaphore::new(AT_ONCE))
}

fn count_request() -> Result<(), String> {
    static RECENT: Mutex<VecDeque<Instant>> = Mutex::new(VecDeque::new());
    let mut recent = RECENT.lock().map_err(|_| "map tiles are unavailable".to_string())?;
    let now = Instant::now();
    while recent.front().is_some_and(|t| now.duration_since(*t) > Duration::from_secs(60)) {
        recent.pop_front();
    }
    if recent.len() >= PER_MINUTE {
        return Err("too many map tiles asked for in the last minute; try again shortly".into());
    }
    recent.push_back(now);
    Ok(())
}

async fn download(url: &Url) -> Result<(Kind, Vec<u8>, Option<u64>), String> {
    let site = url.host_str().unwrap_or("the tile server").to_string();
    let failed = |e: reqwest::Error| {
        if e.is_timeout() {
            format!("{site} took too long to answer")
        } else {
            // The error's own words include the refusal from `PublicOnly` and the redirect policy.
            let mut why = e.to_string();
            let mut source = std::error::Error::source(&e);
            while let Some(inner) = source {
                why = inner.to_string();
                source = inner.source();
            }
            format!("couldn't reach {site}: {why}")
        }
    };
    let mut response = client()?.get(url.clone()).header(header::ACCEPT, "image/png,image/jpeg,image/webp").send().await.map_err(failed)?;
    if !response.status().is_success() {
        return Err(format!("{site} answered {}", response.status()));
    }
    let headers = response.headers();
    let text = |name: header::HeaderName| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    let kind = text(header::CONTENT_TYPE).as_deref().and_then(Kind::from_type).ok_or_else(|| format!("{site} didn't send a picture"))?;
    if response.content_length().is_some_and(|n| n > MAX_TILE_BYTES as u64) {
        return Err(format!("{site} sent a tile larger than 1 MB"));
    }
    let keep = keep_for(text(header::CACHE_CONTROL).as_deref(), text(header::EXPIRES).as_deref(), text(header::DATE).as_deref());
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        if body.len() + chunk.len() > MAX_TILE_BYTES {
            return Err(format!("{site} sent a tile larger than 1 MB"));
        }
        body.extend_from_slice(&chunk);
    }
    if Kind::sniff(&body) != Some(kind) {
        return Err(format!("{site} didn't send a picture"));
    }
    Ok((kind, body, keep))
}

// The cache: one file a tile in `<app cache>/map-tiles`, named by a hash of its address.
// Each starts with a short header: a marker, when it expires, its kind and its address
// (so two addresses with the same hash can't be confused).

const MARK: &str = "TKTILE1";

/// FNV-1a: the same name for the same address in every build, unlike Rust's own hasher.
fn file_name(url: &str) -> String {
    let hash = url.bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x100000001b3));
    format!("{hash:016x}.tile")
}

pub fn encode_cached(url: &str, expires: u64, kind: Kind, body: &[u8]) -> Vec<u8> {
    let mut out = format!("{MARK}\n{expires}\n{}\n{url}\n", kind as u8).into_bytes();
    out.extend_from_slice(body);
    out
}

/// The tile kept for `url`, if it's there and still fresh at `now`.
pub fn decode_cached(bytes: &[u8], url: &str, now: u64) -> Option<(Kind, Vec<u8>)> {
    let mut rest = bytes;
    let mut lines = Vec::new();
    for _ in 0..4 {
        let end = rest.iter().position(|b| *b == b'\n')?;
        lines.push(std::str::from_utf8(&rest[..end]).ok()?);
        rest = &rest[end + 1..];
    }
    let expires: u64 = lines[1].parse().ok()?;
    let kind = Kind::from_byte(lines[2].parse().ok()?)?;
    (lines[0] == MARK && lines[3] == url && expires > now && Kind::sniff(rest) == Some(kind)).then(|| (kind, rest.to_vec()))
}

fn cache_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_cache_dir().ok().map(|d| d.join("map-tiles"))
}

fn read_cached(dir: &Path, url: &str) -> Option<(Kind, Vec<u8>)> {
    let path = dir.join(file_name(url));
    let found = decode_cached(&std::fs::read(&path).ok()?, url, unix_now());
    if found.is_none() {
        let _ = std::fs::remove_file(&path);
    }
    found
}

fn write_cached(dir: &Path, url: &str, kind: Kind, body: &[u8], keep: u64) {
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    // Written beside it and renamed, so a half-written tile is never read.
    let path = dir.join(file_name(url));
    let part = path.with_extension("part");
    if std::fs::write(&part, encode_cached(url, unix_now() + keep, kind, body)).is_ok() {
        let _ = std::fs::rename(&part, &path);
    }
    static WRITES: Mutex<usize> = Mutex::new(0);
    let due = WRITES.lock().map(|mut n| {
        *n += 1;
        *n % 100 == 1
    });
    if due.unwrap_or(false) {
        prune(dir);
    }
}

/// Keep the cache to `MAX_CACHED` tiles, dropping the oldest written.
fn prune(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    if files.len() <= MAX_CACHED {
        return;
    }
    files.sort();
    let extra = files.len() - MAX_CACHED * 3 / 4;
    for (_, path) in files.into_iter().take(extra) {
        let _ = std::fs::remove_file(path);
    }
}

/// JS: `invoke('map_tile', { address, z, x, y })`. One tile: its kind as one byte
/// (0 PNG, 1 JPEG, 2 WebP), then the picture.
#[tauri::command]
pub async fn map_tile(app: AppHandle, address: String, z: u32, x: u32, y: u32) -> Result<tauri::ipc::Response, String> {
    let url = tile_url(&address, z, x, y)?;
    let key = url.as_str().to_string();
    let dir = cache_dir(&app);
    let reply = |kind: Kind, body: Vec<u8>| {
        let mut out = Vec::with_capacity(body.len() + 1);
        out.push(kind as u8);
        out.extend(body);
        tauri::ipc::Response::new(out)
    };
    if let Some((kind, body)) = dir.as_deref().and_then(|d| read_cached(d, &key)) {
        return Ok(reply(kind, body));
    }
    let _turn = gate().acquire().await.map_err(|e| e.to_string())?;
    // Another card may have fetched it while this one waited.
    if let Some((kind, body)) = dir.as_deref().and_then(|d| read_cached(d, &key)) {
        return Ok(reply(kind, body));
    }
    count_request()?;
    let (kind, body, keep) = download(&url).await?;
    if let (Some(dir), Some(keep)) = (dir.as_deref(), keep) {
        write_cached(dir, &key, kind, &body, keep);
    }
    Ok(reply(kind, body))
}

#[cfg(test)]
mod tests {
    use super::*;

    const OSM: &str = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

    #[test]
    fn fills_in_a_tile_address() {
        assert_eq!(tile_url(OSM, 3, 4, 5).unwrap().as_str(), "https://tile.openstreetmap.org/3/4/5.png");
        assert!(tile_url("https://a.example.com/t/{z}/{x}/{y}.png?key=abc", 0, 0, 0).is_ok());
    }

    #[test]
    fn refuses_addresses_that_arent_tiles_on_the_public_web() {
        for bad in [
            "http://tile.openstreetmap.org/{z}/{x}/{y}.png",
            "file:///C:/{z}/{x}/{y}.png",
            "https://tile.openstreetmap.org/{z}/{x}.png",
            "https://tile.openstreetmap.org/{z}/{x}/{y}/{y}.png",
            "https://tile.openstreetmap.org/{z}/{x}/{y}.png{s}",
            "https://user:pw@tile.openstreetmap.org/{z}/{x}/{y}.png",
            "https://tile.openstreetmap.org:8443/{z}/{x}/{y}.png",
            "https://localhost/{z}/{x}/{y}.png",
            "https://printer/{z}/{x}/{y}.png",
            "https://nas.local/{z}/{x}/{y}.png",
            "https://127.0.0.1/{z}/{x}/{y}.png",
            "https://2130706433/{z}/{x}/{y}.png",
            "https://0x7f.1/{z}/{x}/{y}.png",
            "https://10.0.0.8/{z}/{x}/{y}.png",
            "https://192.168.1.1/{z}/{x}/{y}.png",
            "https://169.254.169.254/{z}/{x}/{y}.png",
            "https://[::1]/{z}/{x}/{y}.png",
            "https://[::ffff:192.168.0.1]/{z}/{x}/{y}.png",
            "https://[fd00::1]/{z}/{x}/{y}.png",
            "https://[fe80::1]/{z}/{x}/{y}.png",
        ] {
            assert!(tile_url(bad, 1, 0, 0).is_err(), "{bad} should be refused");
        }
        assert!(tile_url(&format!("https://example.com/{}/{{z}}/{{x}}/{{y}}", "a".repeat(600)), 0, 0, 0).is_err());
    }

    #[test]
    fn refuses_tiles_that_dont_exist() {
        assert!(tile_url(OSM, 20, 0, 0).is_err());
        assert!(tile_url(OSM, 2, 4, 0).is_err());
        assert!(tile_url(OSM, 2, 0, 4).is_err());
        assert!(tile_url(OSM, 19, (1 << 19) - 1, 0).is_ok());
    }

    #[test]
    fn tells_public_addresses_from_private_ones() {
        for ip in ["1.1.1.1", "151.101.2.217", "2a04:4e42::347", "2606:4700::1111"] {
            assert!(is_public_ip(ip.parse().unwrap()), "{ip} is public");
        }
        for ip in ["0.0.0.0", "127.0.0.53", "10.1.2.3", "100.64.0.1", "172.16.0.1", "172.31.255.255", "192.168.0.1", "169.254.169.254", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:c0a8:101::1", "2001:db8::1", "2001:0:1::1"] {
            assert!(!is_public_ip(ip.parse().unwrap()), "{ip} is private");
        }
    }

    #[test]
    fn keeps_tiles_as_long_as_the_server_says() {
        assert_eq!(keep_for(Some("max-age=86400, stale-while-revalidate=604800"), None, None), Some(86400));
        assert_eq!(keep_for(Some("public, no-store"), None, None), None);
        assert_eq!(keep_for(Some("no-cache"), None, None), None);
        assert_eq!(keep_for(Some("max-age=0"), None, None), None);
        assert_eq!(keep_for(Some("max-age=999999999"), None, None), Some(MAX_KEEP));
        assert_eq!(keep_for(None, Some("Sun, 06 Nov 1994 10:49:37 GMT"), Some("Sun, 06 Nov 1994 08:49:37 GMT")), Some(7200));
        assert_eq!(keep_for(None, Some("Sun, 06 Nov 1994 08:49:37 GMT"), Some("Sun, 06 Nov 1994 09:49:37 GMT")), None);
        assert_eq!(keep_for(None, None, None), Some(WEEK));
        assert_eq!(keep_for(Some("public"), Some("garbage"), None), Some(WEEK));
    }

    #[test]
    fn reads_http_dates() {
        assert_eq!(http_date("Sun, 06 Nov 1994 08:49:37 GMT"), Some(784111777));
        assert_eq!(http_date("Thu, 01 Jan 1970 00:00:00 GMT"), Some(0));
        assert_eq!(http_date("Tue, 29 Feb 2028 12:00:00 GMT"), Some(1835438400));
        assert_eq!(http_date("Sunday, 06-Nov-94 08:49:37 GMT"), None);
        assert_eq!(http_date("Sun, 06 Nov 1994 08:49:37 PST"), None);
    }

    #[test]
    fn knows_pictures_by_their_bytes() {
        assert_eq!(Kind::sniff(b"\x89PNG\r\n\x1a\n...."), Some(Kind::Png));
        assert_eq!(Kind::sniff(&[0xff, 0xd8, 0xff, 0xe0]), Some(Kind::Jpeg));
        assert_eq!(Kind::sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some(Kind::Webp));
        assert_eq!(Kind::sniff(b"<svg xmlns="), None);
        assert_eq!(Kind::from_type("image/png; charset=binary"), Some(Kind::Png));
        assert_eq!(Kind::from_type("image/svg+xml"), None);
        assert_eq!(Kind::from_type("text/html"), None);
    }

    #[test]
    fn cached_tiles_are_read_back_only_while_fresh_and_for_their_own_address() {
        let png = b"\x89PNG\r\n\x1a\nrest".to_vec();
        let url = "https://tile.openstreetmap.org/1/0/0.png";
        let saved = encode_cached(url, 1000, Kind::Png, &png);
        assert_eq!(decode_cached(&saved, url, 999), Some((Kind::Png, png.clone())));
        assert_eq!(decode_cached(&saved, url, 1000), None);
        assert_eq!(decode_cached(&saved, "https://tile.openstreetmap.org/1/0/1.png", 999), None);
        assert_eq!(decode_cached(b"TKTILE1\n5", url, 0), None);
        assert_ne!(file_name(url), file_name("https://tile.openstreetmap.org/1/1/0.png"));
    }
}
