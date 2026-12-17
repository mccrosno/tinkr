# Makes a speech recording for e2e/voice.e2e.ts (Windows): a 16 kHz mono WAV of a computer voice
# reading a few sentences, which Chromium's fake microphone plays over and over.
#   powershell -File e2e/voice-clip.ps1 C:\path\clip.wav
param([Parameter(Mandatory = $true)][string]$Out)
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
$s.SetOutputToWaveFile($Out, $format)
$s.Speak("Add a button to the message box that starts voice dictation. While I am talking, show the words in a dimmer color. When I pause, keep them as normal text so I can edit them. Also make sure that undo does not step through every guess.")
$s.Dispose()
