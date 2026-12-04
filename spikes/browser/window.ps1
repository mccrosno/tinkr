# Saves a picture of the second dev copy's window only, even when other windows cover it
# (PrintWindow asks the window to draw itself). Usage: window.ps1 <out.png>
param([Parameter(Mandatory)][string]$Out)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[void][Win]::SetProcessDPIAware()
# By title, and only a debug build's process, so the installed Tinkr is never pictured.
$h = [IntPtr](Get-Process tinkr | Where-Object { $_.MainWindowTitle -eq "Tinkr (second copy)" } | Select-Object -First 1).MainWindowHandle
if ($h -eq [IntPtr]::Zero) { Write-Error "The second copy's window isn't there."; exit 1 }
$r = New-Object Win+RECT
[void][Win]::GetWindowRect($h, [ref]$r)
$bitmap = New-Object System.Drawing.Bitmap ($r.Right - $r.Left), ($r.Bottom - $r.Top)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$dc = $graphics.GetHdc()
# 2 = PW_RENDERFULLCONTENT, which includes what WebView2 draws.
[void][Win]::PrintWindow($h, $dc, 2)
$graphics.ReleaseHdc($dc)
$bitmap.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose(); $bitmap.Dispose()
Write-Output "saved $Out"
