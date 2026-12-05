//! Watching another window on Linux (and the BSDs), for the Window view panel and
//! `api.capture`.
//!
//! The web's `getDisplayMedia` can't be used here: WebKitGTK asks for the picture only as
//! a "linear" GPU buffer, which some drivers (NVIDIA's) can't give, and then nothing ever
//! arrives. So Tinkr does it itself:
//!
//! 1. The desktop's ScreenCast portal shows its picker (the user's choice, and consent).
//! 2. A GStreamer pipeline reads that PipeWire stream into ordinary memory, scales it and
//!    encodes each frame as a JPEG.
//! 3. A thread sends the frames to the page, which draws them (src/capture/native.ts).
//!
//! Windows and macOS use the webview's own screen sharing, so their commands here only
//! say "not this way".

#[cfg(not(any(windows, target_os = "macos")))]
pub use linux::*;

#[cfg(not(any(windows, target_os = "macos")))]
mod linux {
    use std::collections::HashMap;
    use std::os::fd::{AsRawFd, OwnedFd};
    use std::sync::Arc;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::thread;
    use std::time::Duration;

    use ashpd::desktop::screencast::{CursorMode, Screencast, SelectSourcesOptions, SourceType};
    use ashpd::desktop::{PersistMode, ResponseError, Session};
    use gstreamer as gst;
    use gstreamer::prelude::*;
    use gstreamer_app::AppSink;
    use tauri::State;
    use tauri::ipc::{Channel, InvokeResponseBody};

    /// Frames sent that the page hasn't drawn yet. Past this, newer frames replace older
    /// ones in the pipeline instead of queueing up.
    const MAX_UNDRAWN: u32 = 2;

    /// What a command and a capture's thread share. `Arc` lets both own it; the atomics
    /// let both change it without a lock.
    #[derive(Default)]
    struct Flags {
        stop: AtomicBool,
        undrawn: AtomicU32,
    }

    /// The captures running now, by id.
    #[derive(Default)]
    pub struct CaptureState {
        next: AtomicU32,
        running: Mutex<HashMap<u32, Arc<Flags>>>,
    }

    /// The portal's side of a capture. Dropping the file descriptor and closing the
    /// session is what tells the desktop that nothing is being shared any more.
    struct Portal {
        session: Session<Screencast>,
        fd: OwnedFd,
        node: u32,
    }

    #[tauri::command]
    pub fn capture_native() -> bool {
        true
    }

    /// Ask what to watch and start sending it to `on_frame`: JPEG bytes for each frame,
    /// then one string saying why it ended. `None` if the user closed the picker.
    #[tauri::command]
    pub async fn capture_start(state: State<'_, CaptureState>, on_frame: Channel<InvokeResponseBody>) -> Result<Option<u32>, String> {
        // `?` returns early with the error; `map_err` first turns it into a message.
        gst::init().map_err(|e| format!("couldn't start GStreamer: {e}"))?;

        // Development builds can use a moving test picture instead of the picker.
        let (source, portal) = if cfg!(debug_assertions) && std::env::var_os("TINKR_CAPTURE_TEST").is_some() {
            ("videotestsrc is-live=true pattern=ball ! video/x-raw,width=1896,height=998,framerate=60/1".to_string(), None)
        } else {
            // `let ... else` takes the value out of `Some`, or runs the block, which must leave.
            let Some(portal) = ask_portal().await? else { return Ok(None) };
            let source = format!(
                "pipewiresrc fd={} path={} always-copy=true ! video/x-raw",
                portal.fd.as_raw_fd(),
                portal.node
            );
            (source, Some(portal))
        };

        let (pipeline, sink) = build(&source)?;
        let flags = Arc::new(Flags::default());
        let id = state.next.fetch_add(1, Ordering::Relaxed) + 1;
        // `lock` only fails if another thread panicked while holding it.
        state.running.lock().map_err(|e| e.to_string())?.insert(id, flags.clone());

        // `move` gives the thread its own pipeline, portal and flags to keep.
        thread::spawn(move || {
            let reason = send_frames(&pipeline, &sink, &flags, &on_frame);
            // `let _ =` ignores failures: there's nothing left to do about them.
            let _ = pipeline.set_state(gst::State::Null);
            if let Some(portal) = portal {
                // Waits here (on this thread) for the async call to finish.
                let _ = tauri::async_runtime::block_on(portal.session.close());
                drop(portal.fd);
            }
            if let Ok(text) = serde_json::to_string(&reason) {
                let _ = on_frame.send(InvokeResponseBody::Json(text));
            }
        });
        Ok(Some(id))
    }

    /// The page drew a frame, so another may be sent.
    #[tauri::command]
    pub fn capture_ack(state: State<'_, CaptureState>, id: u32) {
        if let Ok(running) = state.running.lock()
            && let Some(flags) = running.get(&id)
        {
            // Never below zero. Only this command counts down, so checking first is enough.
            if flags.undrawn.load(Ordering::Relaxed) > 0 {
                flags.undrawn.fetch_sub(1, Ordering::Relaxed);
            }
        }
    }

    #[tauri::command]
    pub fn capture_stop(state: State<'_, CaptureState>, id: u32) {
        if let Ok(mut running) = state.running.lock()
            && let Some(flags) = running.remove(&id)
        {
            flags.stop.store(true, Ordering::Relaxed);
        }
    }

    /// The desktop's picker. `None` if the user closed it.
    async fn ask_portal() -> Result<Option<Portal>, String> {
        let failed = |e: ashpd::Error| format!("the desktop couldn't share a window: {e}");
        let screencast = Screencast::new().await.map_err(failed)?;
        let session = screencast.create_session(Default::default()).await.map_err(failed)?;
        let options = SelectSourcesOptions::default()
            .set_cursor_mode(CursorMode::EMBEDDED)
            .set_sources(SourceType::WINDOW | SourceType::MONITOR)
            .set_multiple(false)
            .set_persist_mode(PersistMode::DoNot);
        screencast.select_sources(&session, options).await.map_err(failed)?;
        let response = screencast.start(&session, None, Default::default()).await.map_err(failed)?.response();
        let streams = match response {
            Ok(streams) => streams,
            Err(ashpd::Error::Response(ResponseError::Cancelled)) => {
                let _ = session.close().await;
                return Ok(None);
            }
            Err(e) => return Err(failed(e)),
        };
        let node = streams.streams().first().ok_or("the desktop shared nothing")?.pipe_wire_node_id();
        let fd = screencast.open_pipe_wire_remote(&session, Default::default()).await.map_err(failed)?;
        Ok(Some(Portal { session, fd, node }))
    }

    /// The pipeline from `source` to JPEG frames, started.
    fn build(source: &str) -> Result<(gst::Pipeline, AppSink), String> {
        // At most 30 frames a second and 1600 pixels a side, which keeps the work small.
        // `capssetter` replaces the pixel shape some portals report (a nonsense value
        // that makes scaling overflow) with square pixels.
        let description = format!(
            "{source} ! videorate drop-only=true max-rate=30 \
             ! capssetter caps=video/x-raw,pixel-aspect-ratio=1/1 join=true replace=false \
             ! videoconvert ! videoscale \
             ! video/x-raw,width=(int)[1,1600],height=(int)[1,1600],pixel-aspect-ratio=1/1 \
             ! jpegenc quality=80 ! appsink name=sink max-buffers=1 drop=true sync=false"
        );
        let pipeline = gst::parse_launch(&description)
            .map_err(|e| format!("couldn't set up the video (is GStreamer's PipeWire plugin installed?): {e}"))?
            .downcast::<gst::Pipeline>()
            .map_err(|_| "couldn't set up the video".to_string())?;
        let sink = pipeline
            .by_name("sink")
            .and_then(|element| element.downcast::<AppSink>().ok())
            .ok_or("couldn't set up the video")?;
        pipeline.set_state(gst::State::Playing).map_err(|e| format!("couldn't start the video: {e}"))?;
        Ok((pipeline, sink))
    }

    /// Send frames until told to stop or the stream ends; returns why it ended.
    fn send_frames(pipeline: &gst::Pipeline, sink: &AppSink, flags: &Flags, on_frame: &Channel<InvokeResponseBody>) -> String {
        let bus = pipeline.bus();
        while !flags.stop.load(Ordering::Relaxed) {
            // An error is posted to the pipeline's message bus.
            if let Some(message) = bus.as_ref().and_then(|bus| bus.pop_filtered(&[gst::MessageType::Error]))
                && let gst::MessageView::Error(error) = message.view()
            {
                return format!("the video stopped: {}", error.error());
            }
            if sink.is_eos() {
                return "the window is no longer shared".to_string();
            }
            if flags.undrawn.load(Ordering::Relaxed) >= MAX_UNDRAWN {
                thread::sleep(Duration::from_millis(5));
                continue;
            }
            // Waits a little for a frame, then goes round to check `stop` again. A window
            // that isn't changing sends none.
            let Some(sample) = sink.try_pull_sample(gst::ClockTime::from_mseconds(100)) else { continue };
            // `map_readable` lends the frame's bytes until `map` is dropped.
            let Some(map) = sample.buffer().and_then(|buffer| buffer.map_readable().ok()) else { continue };
            flags.undrawn.fetch_add(1, Ordering::Relaxed);
            if on_frame.send(InvokeResponseBody::Raw(map.to_vec())).is_err() {
                break; // the page is gone
            }
        }
        "stopped".to_string()
    }
}

#[cfg(any(windows, target_os = "macos"))]
pub use elsewhere::*;

#[cfg(any(windows, target_os = "macos"))]
mod elsewhere {
    use tauri::ipc::{Channel, InvokeResponseBody};

    #[derive(Default)]
    pub struct CaptureState;

    #[tauri::command]
    pub fn capture_native() -> bool {
        false
    }

    #[tauri::command]
    pub async fn capture_start(on_frame: Channel<InvokeResponseBody>) -> Result<Option<u32>, String> {
        let _ = on_frame;
        Err("this system uses the webview's screen sharing".into())
    }

    #[tauri::command]
    pub fn capture_ack(id: u32) {
        let _ = id;
    }

    #[tauri::command]
    pub fn capture_stop(id: u32) {
        let _ = id;
    }
}
