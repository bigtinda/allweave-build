$ErrorActionPreference = "Stop"
# Offline consistency checks for the Windows installer.
#
# test-installer.ps1 can only run on a clean user profile, so this script keeps
# the pieces that must agree (product name, shortcut names, registry keys,
# version format) verifiable on any machine.

$root = $PSScriptRoot
function Fail([string]$message) { throw $message }

$desktop = Get-Content -LiteralPath (Join-Path $root "desktop.json") -Raw | ConvertFrom-Json
$installer = Get-Content -LiteralPath (Join-Path $root "installer.nsi") -Raw
$smoke = Get-Content -LiteralPath (Join-Path $root "test-installer.ps1") -Raw
$compile = Get-Content -LiteralPath (Join-Path $root "compile-installer.ps1") -Raw

# 1. desktop.json owns the version and it must be a three-part release version.
if ($desktop.version -notmatch '^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$') {
	Fail "desktop.json version is not a three-part release version: $($desktop.version)"
}

# 2. Product name: desktop.json productName drives the wizard, shortcuts and ARP entry.
$productName = $desktop.productName
if (-not $productName) { Fail "desktop.json has no productName" }
foreach ($define in @(
	"!define PRODUCT_NAME `"$productName`"",
	"!define SHORTCUT_NAME `"$productName`""
)) {
	if (-not $installer.Contains($define)) { Fail "installer.nsi is missing: $define" }
}
foreach ($usage in @(
	'${PRODUCT_NAME}',
	'${SHORTCUT_NAME}.lnk',
	'Name "${PRODUCT_NAME}'
)) {
	if (-not $installer.Contains($usage)) { Fail "installer.nsi does not use the shared define: $usage" }
}
if ($installer -match '"AllWeave Build\.lnk"') { Fail "installer.nsi still contains the legacy shortcut name." }

# 3. The smoke test must look for exactly the shortcuts the installer creates.
foreach ($shortcut in @('"$productName.lnk"', 'Get-ReleaseVersion')) {
	if (-not $smoke.Contains($shortcut)) { Fail "test-installer.ps1 does not match installer.nsi: $shortcut" }
}
if ($smoke -match 'AllWeave Build\.lnk') { Fail "test-installer.ps1 still expects the legacy shortcut name." }

# 4. Version format: NSIS needs four parts, Windows reports four, releases use three.
if ($installer -notmatch 'VIProductVersion "\$\{APP_VERSION\}\.0"') {
	Fail "installer.nsi must pin a four-part VIProductVersion derived from the release version."
}
if ($installer -notmatch 'VIAddVersionKey "ProductVersion" "\$\{APP_VERSION\}"') {
	Fail "installer.nsi must publish the three-part release version as ProductVersion."
}
foreach ($name in @("test-installer.ps1", "compile-installer.ps1")) {
	$content = Get-Content -LiteralPath (Join-Path $root $name) -Raw
	if (-not $content.Contains('function Get-ReleaseVersion')) {
		Fail "$name must normalize four-part Windows versions before comparing release versions."
	}
}

# 5. Registry keys stay in sync between the installer and its smoke test.
foreach ($key in @('Software\AllWeave\Build', 'Uninstall\AllWeaveBuild')) {
	if (-not $installer.Contains($key)) { Fail "installer.nsi is missing registry key: $key" }
	if (-not $smoke.Contains($key.Replace('\', '/'))) { Fail "test-installer.ps1 is missing registry key: $key" }
}

# 6. User data survives upgrade and uninstall.
foreach ($path in @('data', 'workspaces', 'workspace-roots.txt')) {
	if (-not $installer.Contains($path)) { Fail "installer.nsi does not mention preserved data: $path" }
	if (-not $smoke.Contains($path)) { Fail "test-installer.ps1 does not verify preserved data: $path" }
}

Write-Output "Installer consistency checks passed: product name, shortcuts, registry keys, version format and preserved data."
