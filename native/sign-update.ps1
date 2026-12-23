# Run in PowerShell 7 on the release workstation. Only the public key goes into Git.
[CmdletBinding(DefaultParameterSetName='Sign')]
param(
 [Parameter(Mandatory, ParameterSetName='Init')][switch]$Initialize,
 [Parameter(Mandatory, ParameterSetName='Sign')][string]$Installer
)
$ErrorActionPreference='Stop'
$name='LutinStudio.Release.v2'
$public=Join-Path $PSScriptRoot 'update-public.der'
if ($Initialize -and ![System.Security.Cryptography.CngKey]::Exists($name)) {
 if(Test-Path -LiteralPath $public){ throw 'This checkout already trusts a release key. Use the original signing account.' }
 $options=[System.Security.Cryptography.CngKeyCreationParameters]::new()
 $options.KeyUsage=[System.Security.Cryptography.CngKeyUsages]::Signing
 $options.ExportPolicy=[System.Security.Cryptography.CngExportPolicies]::None
 $options.Parameters.Add([System.Security.Cryptography.CngProperty]::new("Length",[BitConverter]::GetBytes([int]3072),[System.Security.Cryptography.CngPropertyOptions]::None))
 $key=[System.Security.Cryptography.CngKey]::Create([System.Security.Cryptography.CngAlgorithm]::Rsa,$name,$options)
} else {
 $key=[System.Security.Cryptography.CngKey]::Open($name)
}
$rsa=[System.Security.Cryptography.RSACng]::new($key)
try {
 if ($rsa.KeySize -lt 2048) { throw 'Expected RSA 2048 or stronger' }
 $der=$rsa.ExportRSAPublicKey()
 if ($Initialize -and !(Test-Path -LiteralPath $public)) { [IO.File]::WriteAllBytes($public,$der) }
 if ([Convert]::ToBase64String($der) -cne [Convert]::ToBase64String([IO.File]::ReadAllBytes($public))) { throw 'Different release key' }
 if ($Initialize) { return }
 $file=Get-Item -LiteralPath $Installer
 if ($file.Name -cnotmatch '^Lutin-Studio-(\d+\.\d+\.\d+)-x64-setup\.exe$') { throw 'Unexpected installer name' }
 $hash=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
 $message=[Text.Encoding]::ASCII.GetBytes($file.Name+" "+$hash)
 $signature=$rsa.SignData($message,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
 [IO.File]::WriteAllBytes($file.FullName+'.sig',$signature)
} finally {
 $rsa.Dispose()
 $key.Dispose()
}
