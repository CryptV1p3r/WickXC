# Tells QuantTerminal Pro what the media players of this computer play, and hands them its commands.
# It asks Windows for what the media keys and the volume flyout use: the media sessions of all players,
# browsers included. It writes a line of JSON whenever something changed, reads a command per line,
# and ends when the app that started it does. Windows gets the whole text as an argument, so it has no
# double quotes and stays well below 32,000 characters.

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false
$reader = New-Object System.IO.StreamReader ([Console]::OpenStandardInput()), $utf8
$writer = New-Object System.IO.StreamWriter ([Console]::OpenStandardOutput()), $utf8
$writer.AutoFlush = $true

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$songType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$pictureType = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$toStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1
$sha = [System.Security.Cryptography.SHA256]::Create()

function Wait-For($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  if (-not $task.Wait(3000)) { throw 'A media player did not answer in time' }
  $task.Result
}

# The names people know programs by are those in the start menu.
$menu = $null
try { $menu = (New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder') } catch { }
$names = @{}
function Get-ProgramName($id) {
  if (-not $names.ContainsKey($id)) {
    $names[$id] = ''
    try { $names[$id] = [string]$menu.ParseName($id).Name } catch { }
  }
  $names[$id]
}

function Read-Cover($thumbnail) {
  $picture = Wait-For ($thumbnail.OpenReadAsync()) $pictureType
  $stream = $toStream.Invoke($null, @($picture))
  try {
    $bytes = New-Object System.IO.MemoryStream
    $stream.CopyTo($bytes)
    if ($bytes.Length -eq 0 -or $bytes.Length -gt 4194304) { return $null }
    , $bytes.ToArray()
  } finally { $stream.Dispose() }
}

$manager = Wait-For ($managerType::RequestAsync()) $managerType
$sent = @{}    # covers the app has
$songs = @{}   # by player: its song, the cover, and until when to look for a new one, which comes after the title
$said = ''
$quick = [DateTime]::UtcNow
$pending = $reader.ReadLineAsync()

while ($true) {
  # Right after a command the answer should show at once.
  $pause = if ([DateTime]::UtcNow -lt $quick) { 80 } else { 400 }
  $command = $null
  if ($pending.Wait($pause)) {
    if ($null -eq $pending.Result) { exit 0 }
    $command = ConvertFrom-Json $pending.Result
    $pending = $reader.ReadLineAsync()
    $quick = [DateTime]::UtcNow.AddSeconds(2)
  }

  $players = @()
  $seen = @{}
  $first = $null
  try { $first = $manager.GetCurrentSession().SourceAppUserModelId } catch { }
  foreach ($session in $manager.GetSessions()) {
    try {
      $program = $session.SourceAppUserModelId
      $seen[$program] = 1 + [int]$seen[$program]
      $id = $program + '#' + $seen[$program]
      $controls = $session.GetPlaybackInfo().Controls
      if ($null -ne $command -and $command.player -eq $id) {
        $null = switch ($command.action) {
          'play' { if ($controls.IsPlayEnabled) { $session.TryPlayAsync() } else { $session.TryTogglePlayPauseAsync() } }
          'pause' { if ($controls.IsPauseEnabled) { $session.TryPauseAsync() } else { $session.TryTogglePlayPauseAsync() } }
          'next' { $session.TrySkipNextAsync() }
          'previous' { $session.TrySkipPreviousAsync() }
        }
      }
      $playing = [string]$session.GetPlaybackInfo().PlaybackStatus -eq 'Playing'
      $song = Wait-For ($session.TryGetMediaPropertiesAsync()) $songType
      if (-not $song.Title -and -not $playing) { continue }

      $key = $song.Title, $song.Artist, $song.AlbumTitle -join [char]10
      if ($null -eq $songs[$id] -or $songs[$id].key -ne $key) { $songs[$id] = @{ key = $key; cover = $null; until = [DateTime]::UtcNow.AddSeconds(5) } }
      if ([DateTime]::UtcNow -lt $songs[$id].until -and $null -ne $song.Thumbnail) {
        try {
          $bytes = Read-Cover $song.Thumbnail
          if ($null -ne $bytes) {
            $hash = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-', '').ToLower()
            if (-not $sent.ContainsKey($hash)) {
              if ($sent.Count -ge 20) { $sent.Clear() }
              $sent[$hash] = $true
              $writer.WriteLine((ConvertTo-Json @{ cover = $hash; bytes = [Convert]::ToBase64String($bytes) } -Compress))
            }
            $songs[$id].cover = $hash
          }
        } catch { }
      }
      $players += @{
        id = $id; program = $program; name = Get-ProgramName $program; current = $program -eq $first
        title = [string]$song.Title; artist = [string]$song.Artist; playing = $playing; cover = $songs[$id].cover
        toggle = $controls.IsPlayPauseToggleEnabled -or $(if ($playing) { $controls.IsPauseEnabled } else { $controls.IsPlayEnabled })
        next = $controls.IsNextEnabled; previous = $controls.IsPreviousEnabled
      }
    } catch { }   # It closed while it was asked.
  }

  $line = ConvertTo-Json @{ players = $players } -Compress -Depth 4
  if ($line -ne $said) {
    $said = $line
    $writer.WriteLine($line)
  }
}
