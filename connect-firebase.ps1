param([switch]$Import,[switch]$Index,[switch]$RunWorker,[switch]$Serve)
$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$keys=@(Get-ChildItem -File -Filter '*-firebase-adminsdk-*.json')
if($keys.Count -ne 1){throw 'Expected exactly one locally placed Firebase service account JSON. Otherwise configure ADC manually.'}
$key=Get-Content -LiteralPath $keys[0].FullName -Raw | ConvertFrom-Json
if($key.type -ne 'service_account' -or $key.project_id -ne 'yohaku-2964c'){throw 'Unexpected project or credential type; no cloud operations performed.'}
$env:GOOGLE_APPLICATION_CREDENTIALS=$keys[0].FullName
$env:YOHAKU_FIREBASE_PROJECT=$key.project_id
$env:YOHAKU_FIRESTORE_PYTHON=(Resolve-Path '.\.venv-embed\Scripts\python.exe').Path
$py=$env:YOHAKU_FIRESTORE_PYTHON
if(-not (Select-String -Path .gitignore -SimpleMatch '*-firebase-adminsdk-*.json')){Add-Content .gitignore '*-firebase-adminsdk-*.json'}
if($Import){& $py -B firestore_worker.py --import-local; if($LASTEXITCODE){throw 'Import failed'}}
if($Index){& $py -B firestore_index.py; if($LASTEXITCODE){throw 'Index setup failed'}}
if($RunWorker){& $py -B firestore_worker.py --pages 3 --limit 200; if($LASTEXITCODE){throw 'Collection failed'}}
if($Serve){node server.mjs}
if(-not ($Import -or $Index -or $RunWorker -or $Serve)){Write-Output 'Use -Import, -Index, -RunWorker or -Serve. No network action performed.'}
