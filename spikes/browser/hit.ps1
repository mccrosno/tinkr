# Checks clipping in the second copy: raises it without focusing it for a moment, saves
# what is really on screen there, and says which window class a click would reach at each
# "x,y" (page pixels). Usage: hit.ps1 <out.png> "x,y,w,h" (the view) "x,y" ["x,y" ...]
param([Parameter(Mandatory)][string]$Out, [Parameter(Mandatory)][string]$View, [Parameter(ValueFromRemainingArguments)][string[]]$Points)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public static class Hit {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);
}
"@
# Per-monitor aware, so coordinates are real pixels on every screen.
[void][Hit]::SetProcessDpiAwarenessContext([IntPtr](-4))
$h = [IntPtr](Get-Process tinkr | Where-Object { $_.MainWindowTitle -eq "Tinkr (second copy)" } | Select-Object -First 1).MainWindowHandle
if ($h -eq [IntPtr]::Zero) { Write-Error "The second copy's window isn't there."; exit 1 }
$flags = 0x13 # no size, no move, no activate
[void][Hit]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, $flags)
try {
  Start-Sleep -Milliseconds 700
  # Only the view's rectangle (page pixels), never anything beside Tinkr's window.
  $x, $y, $w, $h2 = $View.Split(',') | ForEach-Object { [int]$_ }
  $corner = New-Object Hit+POINT
  $corner.X = $x; $corner.Y = $y
  [void][Hit]::ClientToScreen($h, [ref]$corner)
  $bitmap = New-Object System.Drawing.Bitmap $w, $h2
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.CopyFromScreen($corner.X, $corner.Y, 0, 0, $bitmap.Size)
  $bitmap.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
  foreach ($point in $Points) {
    $x, $y = $point.Split(',')
    $p = New-Object Hit+POINT
    $p.X = [int]$x; $p.Y = [int]$y
    [void][Hit]::ClientToScreen($h, [ref]$p)
    $under = [Hit]::WindowFromPoint($p)
    $chain = @()
    while ($under -ne [IntPtr]::Zero -and $chain.Count -lt 6) {
      $name = New-Object System.Text.StringBuilder 128
      [void][Hit]::GetClassName($under, $name, 128)
      $chain += $name.ToString()
      $under = [Hit]::GetParent($under)
    }
    Write-Output "$point : $($chain -join ' < ')"
  }
} finally {
  [void][Hit]::SetWindowPos($h, [IntPtr](-2), 0, 0, 0, 0, $flags)
}
