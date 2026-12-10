// Runs in every frame of Tinkr's window before the frame's own page does (lib.rs).
//
// A sandboxed page (one with no origin of its own, such as a `show` card) loses WebRTC.
// Its content policy stops its requests, but not WebRTC, which would reach any server named
// to it. The startup switches and the `webrtc` policy directive were tried and do nothing in
// WebView2. Tinkr's own page and ordinary frames are left alone.
if (window !== window.top && window.origin === 'null') {
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    // Not writable or configurable, so the page can't put it back.
    Object.defineProperty(window, name, { value: undefined, writable: false, configurable: false })
  }
}
