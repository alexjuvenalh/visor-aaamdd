# Crea la llave de firma nueva de Visor Hidrico MDD (sin datos de la ANA).
# Uso (PowerShell):
#   powershell -NoProfile -ExecutionPolicy Bypass -File "<carpeta del visor>\android\crear-llave-nueva.ps1"
# No guarda la contrasena en ningun lado salvo en android\keystore.properties (ignorado por git).
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$nueva = Join-Path 'app' 'visor-hidrico-mdd.keystore'

if (Test-Path $nueva) { Write-Host "Ya existe $nueva. No hago nada." -ForegroundColor Yellow; exit 1 }
if (-not (Get-Command keytool -ErrorAction SilentlyContinue)) { Write-Host 'No encuentro keytool (Java). Avisale al asistente.' -ForegroundColor Red; exit 1 }

# 1) Copia de lo anterior (no se borra nada)
if (Test-Path 'app\visor-aaa-mdd.keystore') { Copy-Item 'app\visor-aaa-mdd.keystore' 'app\visor-aaa-mdd-ANTERIOR.keystore' -Force }
if (Test-Path 'keystore.properties') { Copy-Item 'keystore.properties' 'keystore-ANTERIOR.properties' -Force }

# 2) Contrasena nueva, dos veces (no se muestra en pantalla)
$p1 = Read-Host 'Contrasena NUEVA de la llave (minimo 8 caracteres)' -AsSecureString
$p2 = Read-Host 'Repeti la contrasena' -AsSecureString
$t1 = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p1))
$t2 = [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($p2))
if ($t1 -ne $t2) { Write-Host 'Las contrasenas no coinciden. No se cambio nada.' -ForegroundColor Red; exit 1 }
if ($t1.Length -lt 8) { Write-Host 'La contrasena debe tener al menos 8 caracteres. No se cambio nada.' -ForegroundColor Red; exit 1 }
$env:VISOR_PASS = $t1

# 3) Crear la llave nueva
& keytool -genkeypair -keystore $nueva -storetype PKCS12 -alias visor-hidrico-mdd -keyalg RSA -keysize 4096 -validity 10000 -dname 'CN=Alex Juvenal H, O=Proyecto personal, L=Madre de Dios, ST=Madre de Dios, C=PE' -storepass:env VISOR_PASS -keypass:env VISOR_PASS
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $nueva)) {
    Remove-Item Env:VISOR_PASS -ErrorAction SilentlyContinue
    Write-Host 'keytool fallo. No se cambio la configuracion. Mandale una captura al asistente.' -ForegroundColor Red
    exit 1
}

# 4) Configuracion para compilar con la llave nueva
"storeFile=visor-hidrico-mdd.keystore`nstorePassword=$t1`nkeyAlias=visor-hidrico-mdd`nkeyPassword=$t1" | Set-Content -Encoding ASCII 'keystore.properties'
Remove-Item Env:VISOR_PASS -ErrorAction SilentlyContinue
$t1 = $null; $t2 = $null

Write-Host ''
Write-Host 'Listo: llave nueva creada en android\app\visor-hidrico-mdd.keystore' -ForegroundColor Green
Write-Host 'AHORA guarda una copia de ese archivo y de la contrasena fuera de esta PC (USB y gestor de contrasenas).' -ForegroundColor Yellow
