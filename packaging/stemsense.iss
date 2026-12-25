; Inno Setup Script for STEMSense Accessible STEM Reader
; Compile with Inno Setup 6 (ISCC.exe packaging\stemsense.iss) to produce dist\STEMSense-Setup.exe.
; Designed for keyboard-first & screen-reader accessibility:
;   - Standard Windows native controls with clear labels and access keys
;   - Zero custom mouse-only UI or splash images blocking assistive tech
;   - Supports per-user (non-admin) installation via PrivilegesRequiredOverridesAllowed=dialog
;   - Delegates runtime, Chromium, venv, frontend build, and hardware-gated Kokoro setup
;     to Install_STEMSense.bat / scripts\install_windows.ps1

#define MyAppName "STEMSense"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "STEMSense Project"
#define MyAppURL "https://github.com/Jinja270/stemsense"
#define MyAppExeName "Launch_STEMSense.bat"

[Setup]
AppId={{8D4F5B21-7C93-4A6F-B1E2-9A0C3F5D7E41}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\{#MyAppName}
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=no
DisableWelcomePage=no
DisableDirPage=no
DisableReadyPage=no
DisableFinishedPage=no
ShowLanguageDialog=no
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\dist
OutputBaseFilename=STEMSense-Setup
SetupIconFile=..\assets\stemsense.ico
UninstallDisplayIcon={app}\assets\stemsense.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayName={#MyAppName} Accessible STEM Reader
CloseApplications=yes

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel1=Welcome to the STEMSense Setup Wizard
WelcomeLabel2=This wizard installs STEMSense, a keyboard-first and screen-reader accessible STEM textbook reader.%n%nUse Tab, Shift+Tab, Arrow keys, Space, and Enter to navigate every step.%n%nAfter copying files, the accessible command-line bootstrapper will configure Python, Node.js, a dedicated Chromium browser, and optional offline Kokoro TTS based on your hardware.

[Tasks]
Name: "desktopicon"; Description: "&Create a desktop shortcut for STEMSense"; GroupDescription: "Additional shortcuts:"; Flags: checkedonce
Name: "startmenuicon"; Description: "Create a &Start Menu shortcut for STEMSense"; GroupDescription: "Additional shortcuts:"; Flags: checkedonce
Name: "runbootstrap"; Description: "&Run the STEMSense bootstrapper now (recommended)"; GroupDescription: "Setup actions:"; Flags: checkedonce
Name: "skipkokoro"; Description: "&Skip offline Kokoro TTS model download (use Web Speech / cloud fallback)"; GroupDescription: "Optional voice engine:"; Flags: unchecked

[Files]
; Explicit allowlist guarantees .git, .venv, web\node_modules, web\.next, .cache, runtime,
; models, mindmap-out, data\ncert, data\openstax_raw, data\stemsense.db, .env, *.log,
; dist, and packaging\Output are NEVER bundled into STEMSense-Setup.exe.
Source: "..\Install_STEMSense.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Launch_STEMSense.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\launch_stemsense.py"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\pyproject.toml"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\requirements.txt"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\README.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE"; DestDir: "{app}"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\.env.example"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\api\*"; DestDir: "{app}\api"; Flags: ignoreversion recursesubdirs; Excludes: "__pycache__,__pycache__\*,*.pyc,*.pyo,.env,.env.*,*.log"
Source: "..\web\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs; Excludes: "node_modules,node_modules\*,.next,.next\*,test-results,test-results\*,playwright-report,playwright-report\*,.env,.env.*,*.log,tsconfig.tsbuildinfo"
Source: "..\scripts\*"; DestDir: "{app}\scripts"; Flags: ignoreversion recursesubdirs; Excludes: "__pycache__,__pycache__\*,*.pyc,*.pyo,bench_fixtures,bench_fixtures\*,.env,.env.*,*.log"
Source: "..\data\openstax_chapters\*"; DestDir: "{app}\data\openstax_chapters"; Flags: ignoreversion recursesubdirs; Excludes: "*.log,.env,.env.*"
Source: "..\extensions\*"; DestDir: "{app}\extensions"; Flags: ignoreversion recursesubdirs; Excludes: "__pycache__,__pycache__\*,*.pyc,*.pyo,node_modules,node_modules\*,.env,.env.*,*.log"
Source: "..\docs\NVDA_JAWS_GUIDE.md"; DestDir: "{app}\docs"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\assets\stemsense.ico"; DestDir: "{app}\assets"; Flags: ignoreversion
Source: "..\assets\stemsense-logo.svg"; DestDir: "{app}\assets"; Flags: ignoreversion

[Icons]
Name: "{group}\STEMSense"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "Launch STEMSense Accessible STEM Reader"; Tasks: startmenuicon
Name: "{group}\Install or Repair STEMSense"; Filename: "{app}\Install_STEMSense.bat"; WorkingDir: "{app}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "Run STEMSense installer and hardware check"; Tasks: startmenuicon
Name: "{group}\Uninstall STEMSense"; Filename: "{uninstallexe}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "Uninstall STEMSense"; Tasks: startmenuicon
Name: "{autodesktop}\STEMSense"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "Launch STEMSense Accessible STEM Reader"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "&Launch STEMSense after setup completes"; WorkingDir: "{app}"; Flags: postinstall nowait skipifsilent unchecked

[UninstallDelete]
Type: filesandordirs; Name: "{app}\.venv"
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\.cache"
Type: filesandordirs; Name: "{app}\models"
Type: filesandordirs; Name: "{app}\web\node_modules"
Type: filesandordirs; Name: "{app}\web\.next"
Type: filesandordirs; Name: "{app}\web\test-results"
Type: filesandordirs; Name: "{app}\web\playwright-report"
Type: filesandordirs; Name: "{app}\data\backups"
Type: filesandordirs; Name: "{app}\tmp"
Type: filesandordirs; Name: "{app}\__pycache__"
Type: files; Name: "{app}\data\stemsense.db"
Type: files; Name: "{app}\data\stemsense.db-wal"
Type: files; Name: "{app}\data\stemsense.db-shm"
Type: files; Name: "{app}\data\hardware_profile.json"
Type: files; Name: "{app}\data\launcher.log"
Type: files; Name: "{app}\data\install.log"
Type: files; Name: "{app}\*.log"
Type: dirifempty; Name: "{app}\data"
Type: dirifempty; Name: "{app}"

[Code]
var
  BootstrapLogMemo: TNewMemo;
  BootstrapLogPath: String;

procedure InitializeWizard();
begin
  { Native read-only log box embedded directly inside the Installing page so
    setup runs with zero popup cmd.exe windows while staying keyboard/NVDA readable. }
  BootstrapLogMemo := TNewMemo.Create(WizardForm);
  BootstrapLogMemo.Parent := WizardForm.InstallingPage;
  BootstrapLogMemo.Left := WizardForm.ProgressGauge.Left;
  BootstrapLogMemo.Top := WizardForm.ProgressGauge.Top + WizardForm.ProgressGauge.Height + ScaleY(12);
  BootstrapLogMemo.Width := WizardForm.ProgressGauge.Width;
  BootstrapLogMemo.Height := WizardForm.InstallingPage.ClientHeight - BootstrapLogMemo.Top - ScaleY(8);
  BootstrapLogMemo.ReadOnly := True;
  BootstrapLogMemo.ScrollBars := ssVertical;
  BootstrapLogMemo.WordWrap := True;
  BootstrapLogMemo.Visible := False;
end;

procedure OnBootstrapLog(const S: String; const Error, FirstLine: Boolean);
var
  Trimmed: String;
begin
  Trimmed := Trim(S);
  if Trimmed = '' then
    Exit;

  SaveStringToFile(BootstrapLogPath, Trimmed + #13#10, True);

  if Assigned(BootstrapLogMemo) then
  begin
    BootstrapLogMemo.Lines.Add(Trimmed);
    if Pos('[STEP 1/6]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := 'Step 1 of 6: Checking Python runtime...';
      WizardForm.ProgressGauge.Position := 15;
    end
    else if Pos('[STEP 2/6]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := 'Step 2 of 6: Checking Node.js LTS...';
      WizardForm.ProgressGauge.Position := 28;
    end
    else if Pos('[STEP 3/6]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := 'Step 3 of 6: Checking browser availability...';
      WizardForm.ProgressGauge.Position := 40;
    end
    else if Pos('[STEP 4/6]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := 'Step 4 of 6: Installing Python & web packages and building UI...';
      WizardForm.ProgressGauge.Position := 58;
    end
    else if Pos('[STEP 5/6]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := 'Step 5 of 6: Checking ML models and Kokoro TTS...';
      WizardForm.ProgressGauge.Position := 82;
    end
    else if Pos('[STEP 6/6]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := 'Step 6 of 6: Creating shortcuts...';
      WizardForm.ProgressGauge.Position := 95;
    end
    else if Pos('[DONE]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := 'STEMSense configuration complete.';
      WizardForm.ProgressGauge.Position := 100;
    end;
    WizardForm.FilenameLabel.Caption := Trimmed;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  PsExe, ScriptPath, Params, DataDir: String;
  ResultCode: Integer;
  Ok: Boolean;
begin
  if (CurStep <> ssPostInstall) or WizardSilent or (not WizardIsTaskSelected('runbootstrap')) then
    Exit;

  DataDir := ExpandConstant('{app}\data');
  ForceDirectories(DataDir);
  BootstrapLogPath := DataDir + '\install.log';
  SaveStringToFile(BootstrapLogPath, 'STEMSense embedded installer log' + #13#10, False);

  if Assigned(BootstrapLogMemo) then
  begin
    BootstrapLogMemo.Lines.Clear;
    BootstrapLogMemo.Visible := True;
  end;

  WizardForm.ProgressGauge.Min := 0;
  WizardForm.ProgressGauge.Max := 100;
  WizardForm.ProgressGauge.Position := 5;
  if WizardIsTaskSelected('skipkokoro') then
    WizardForm.StatusLabel.Caption := 'Configuring STEMSense runtime (skipping Kokoro TTS)...'
  else
    WizardForm.StatusLabel.Caption := 'Configuring STEMSense runtime and Kokoro TTS...';
  WizardForm.FilenameLabel.Caption := 'Starting setup inside installer (no separate console window)...';

  PsExe := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  ScriptPath := ExpandConstant('{app}\scripts\install_windows.ps1');
  Params := '-NoProfile -ExecutionPolicy Bypass -File "' + ScriptPath + '" -InstallDir "' + ExpandConstant('{app}') + '"';
  if WizardIsTaskSelected('skipkokoro') then
    Params := Params + ' -SkipKokoro';

  Ok := ExecAndLogOutput(PsExe, Params, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode, @OnBootstrapLog);
  if (not Ok) or (ResultCode <> 0) then
  begin
    MsgBox(
      'STEMSense setup encountered an error (exit code ' + IntToStr(ResultCode) + ').' + #13#10 + #13#10 +
      'Please check the log inside this window or open:' + #13#10 + BootstrapLogPath,
      mbError, MB_OK
    );
  end;
end;
