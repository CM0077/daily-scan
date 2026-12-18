$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'Private-State.ps1')
$path = Join-Path ([IO.Path]::GetTempPath()) ('DailyScan-test-'+[guid]::NewGuid())
try {
    Set-PrivateState $path
    Assert-PrivateState $path
    $file = Join-Path $path 'fixture.json'
    Set-Content -LiteralPath $file -Value '{"mock":true}'
    $acl = Get-Acl -LiteralPath $file
    $rules = @($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
    $allowed = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value,'S-1-5-18')
    if ($rules.Count -ne 2 -or @($rules | Where-Object { $_.IdentityReference.Value -notin $allowed -or $_.AccessControlType -ne 'Allow' -or -not $_.IsInherited }).Count -ne 0) { throw 'File did not inherit owner-only permissions.' }
    # Non-empty private state can be reopened without resetting the ACL.
    Set-PrivateState $path
    # Add a deliberately broad test-only ACE; verify the guard rejects it.
    $dirAcl = Get-Acl -LiteralPath $path
    $dirAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-1-0'),'Read','Allow'))
    Set-Acl -LiteralPath $path -AclObject $dirAcl
    $rejected = $false
    try { Assert-PrivateState $path } catch { $rejected = $true }
    if (-not $rejected) { throw 'Unsafe ACL accepted.' }
    Write-Output 'Windows private state ACL test passed.'
} finally {
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
}
