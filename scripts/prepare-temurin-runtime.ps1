param([switch]$Force)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$hostRoot = Join-Path $projectRoot 'extension/native-host'
$metadata = Get-Content -Raw (Join-Path $hostRoot 'runtime-version.json') | ConvertFrom-Json
$tmp = Join-Path $projectRoot 'tmp'
$runtime = Join-Path $hostRoot 'runtime'
$archive = Join-Path $tmp $metadata.archive
$uri = ($metadata.source -replace '/tag/', '/download/') + '/' + $metadata.archive
New-Item -ItemType Directory -Path $tmp -Force | Out-Null
$guard = [IO.File]::Open((Join-Path $tmp 'temurin-stage.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
$staging = Join-Path $tmp ("temurin-jre-" + [Guid]::NewGuid())
$backup = Join-Path $tmp ("previous-temurin-jre-" + [Guid]::NewGuid())
try {
  if ($Force -or -not (Test-Path -LiteralPath $archive -PathType Leaf)) {
    $download = "$archive.download"
    try {
      Invoke-WebRequest -Uri $uri -OutFile $download -UseBasicParsing
      if ((Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash -ne $metadata.archiveSha256) {
        throw 'Downloaded Temurin archive checksum mismatch.'
      }
      Move-Item -LiteralPath $download -Destination $archive -Force
    } finally { if (Test-Path -LiteralPath $download) { Remove-Item -LiteralPath $download } }
  }
  if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $metadata.archiveSha256) {
    throw 'Cached Temurin archive checksum mismatch.'
  }
  # Stage from the verified archive even when an older java.exe is already present.
  Expand-Archive -LiteralPath $archive -DestinationPath $staging
  $sources = @(Get-ChildItem -LiteralPath $staging -Directory)
  if ($sources.Count -ne 1 -or -not (Test-Path -LiteralPath (Join-Path $sources[0].FullName 'bin/java.exe') -PathType Leaf)) {
    throw 'The verified archive did not contain the expected Windows JRE.'
  }
  if (Test-Path -LiteralPath $runtime) { Move-Item -LiteralPath $runtime -Destination $backup }
  try { Move-Item -LiteralPath $sources[0].FullName -Destination $runtime }
  catch {
    if (Test-Path -LiteralPath $backup) { Move-Item -LiteralPath $backup -Destination $runtime }
    throw
  }
  if (Test-Path -LiteralPath $backup) { Remove-Item -LiteralPath $backup -Recurse -Force }
} finally {
  if (Test-Path -LiteralPath $staging) { Remove-Item -LiteralPath $staging -Recurse -Force }
  $guard.Dispose()
}
Write-Output $runtime
