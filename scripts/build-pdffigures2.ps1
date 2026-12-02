param([switch]$Force)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$engineRoot = Join-Path $projectRoot 'extension/native-host/pdffigures2'
$metadata = Get-Content -Raw (Join-Path $engineRoot 'VERSION.json') | ConvertFrom-Json
$targetJar = Join-Path $engineRoot 'pdffigures2.jar'
$buildRoot = Join-Path $projectRoot 'tmp/pdffigures2-build'
$patch = Join-Path $PSScriptRoot 'pdffigures2-security.patch'

function Get-LowerHash([string]$Path) {
  (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function Get-PinnedFile([string]$Uri, [string]$Path, [string]$Hash) {
  if (Test-Path -LiteralPath $Path -PathType Leaf) {
    if ((Get-LowerHash $Path) -ne $Hash) { throw "Unexpected SHA-256 for $Path" }
    return
  }
  $temporary = "$Path.$([Guid]::NewGuid()).download"
  try {
    Invoke-WebRequest -Uri $Uri -OutFile $temporary -UseBasicParsing
    if ((Get-LowerHash $temporary) -ne $Hash) { throw "Download checksum mismatch for $Path" }
    Move-Item -LiteralPath $temporary -Destination $Path
  } finally {
    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
  }
}

New-Item -ItemType Directory -Path $buildRoot -Force | Out-Null
$registry = 'https://repo.maven.apache.org/maven2'
$decoders = @{
  'jai-imageio-core-1.4.0.jar' = $metadata.imageIo.coreSha256
  'jai-imageio-jpeg2000-1.4.0.jar' = $metadata.imageIo.jpeg2000Sha256
}
foreach ($entry in $decoders.GetEnumerator()) {
  $artifact = $entry.Key -replace '-1\.4\.0\.jar$', ''
  Get-PinnedFile "$registry/com/github/jai-imageio/$artifact/1.4.0/$($entry.Key)" (Join-Path $engineRoot $entry.Key) $entry.Value
}
if ((Test-Path -LiteralPath $targetJar -PathType Leaf) -and -not $Force) {
  $installedHash = Get-LowerHash $targetJar
  if ($installedHash -eq $metadata.jarSha256) { Write-Output $targetJar; return }
  if ($installedHash -ne '61b97c6a456b8c993b6c716d0a5f83177dae4521242160f65a51f2ad72459a48') {
    throw 'Unexpected existing PDF engine. Verify its origin or request a fresh build with -Force.'
  }
}

$launcher = Join-Path $buildRoot 'sbt-launch-1.7.1.jar'
Get-PinnedFile "$registry/org/scala-sbt/sbt-launch/1.7.1/sbt-launch-1.7.1.jar" $launcher 'e7b41f1e6cd524a11cb21a3aee8670a6ada17afbc05befa29f1c2c784f1fce58'
$repositories = Join-Path $buildRoot 'repositories'
[IO.File]::WriteAllText($repositories, "[repositories]`nlocal`nmaven-central: $registry/`n")
$javaName = if ($env:OS -eq 'Windows_NT') { 'java.exe' } else { 'java' }
$java = if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME "bin/$javaName" } else { (Get-Command $javaName -ErrorAction Stop).Source }

# Apply the patch to an independent pinned checkout on every new build.
$source = Join-Path $buildRoot ("source-" + [Guid]::NewGuid())
try {
  git -c core.autocrlf=false clone --quiet --no-checkout $metadata.repository $source
  if ($LASTEXITCODE -ne 0) { throw 'Unable to clone PDFFigures2.' }
  Push-Location $source
  try {
    git -c core.autocrlf=false checkout --quiet --detach $metadata.commit
    if ($LASTEXITCODE -ne 0) { throw 'Unable to check out the pinned PDFFigures2 revision.' }
    git apply --whitespace=nowarn $patch
    if ($LASTEXITCODE -ne 0) { throw 'The reviewed dependency patch did not apply.' }
    & $java '-Duser.timezone=UTC' '-Dfile.encoding=UTF-8' '-Dsbt.override.build.repos=true' "-Dsbt.repository.config=$repositories" -jar $launcher assembly
    if ($LASTEXITCODE -ne 0) { throw 'PDFFigures2 assembly failed.' }
    $built = Join-Path $source 'pdffigures2.jar'
    if ((Get-LowerHash $built) -ne $metadata.jarSha256) { throw 'The built PDF engine differs from its release checksum.' }
    Copy-Item -LiteralPath $built -Destination $targetJar -Force
  } finally { Pop-Location }
} finally {
  if (Test-Path -LiteralPath $source) { Remove-Item -Recurse -Force -LiteralPath $source }
}
Write-Output $targetJar
