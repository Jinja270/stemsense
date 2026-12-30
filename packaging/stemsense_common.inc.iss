; Shared Inno Setup include for STEMSense editions (both / teacher / student).
; Included by packaging\stemsense.iss, packaging\stemsense_teacher.iss, and packaging\stemsense_student.iss.
; Expects the following preprocessor defines from the including script:
;   MyAppName, MyEdition, MyAppExeName, MyAppVersion, MyAppPublisher, MyAppURL

#ifndef MyAppDescription
  #define MyAppDescription "Launch " + MyAppName
#endif
#ifndef MyAppUserModelId
  #define MyAppUserModelId "STEMSense.App"
#endif

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "&Create a desktop shortcut for {#MyAppName}"; GroupDescription: "Additional shortcuts:"; Flags: checkedonce
Name: "startmenuicon"; Description: "Create a &Start Menu shortcut for {#MyAppName}"; GroupDescription: "Additional shortcuts:"; Flags: checkedonce
Name: "runbootstrap"; Description: "&Run the {#MyAppName} bootstrapper now (recommended)"; GroupDescription: "Setup actions:"; Flags: checkedonce
Name: "skipkokoro"; Description: "&Skip offline Kokoro TTS model download (use Web Speech / cloud fallback)"; GroupDescription: "Optional voice engine:"; Flags: unchecked

[Files]
; Explicit allowlist guarantees .git, .venv, web\node_modules, web\.next, .cache, runtime,
; models, mindmap-out, data\ncert, data\openstax_raw, data\*.db, .env, *.log,
; dist, and packaging\Output are NEVER bundled into installer executables.
Source: "..\Install_STEMSense.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Launch_STEMSense.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Launch_STEMSense_Teacher.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Launch_STEMSense_Student.bat"; DestDir: "{app}"; Flags: ignoreversion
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
Source: "..\data\cloud_public_config.json"; DestDir: "{app}\data"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\extensions\*"; DestDir: "{app}\extensions"; Flags: ignoreversion recursesubdirs skipifsourcedoesntexist; Excludes: "__pycache__,__pycache__\*,*.pyc,*.pyo,node_modules,node_modules\*,.env,.env.*,*.log"
Source: "..\docs\NVDA_JAWS_GUIDE.md"; DestDir: "{app}\docs"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\assets\stemsense.ico"; DestDir: "{app}\assets"; Flags: ignoreversion
Source: "..\assets\stemsense-logo.svg"; DestDir: "{app}\assets"; Flags: ignoreversion

[Icons]
Name: "{group}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "{#MyAppDescription}"; AppUserModelID: "{#MyAppUserModelId}"; Tasks: startmenuicon
Name: "{group}\Install or Repair {#MyAppName}"; Filename: "{app}\Install_STEMSense.bat"; Parameters: "-Edition {#MyEdition}"; WorkingDir: "{app}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "Run {#MyAppName} installer and hardware check"; Tasks: startmenuicon
Name: "{group}\Uninstall {#MyAppName}"; Filename: "{uninstallexe}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "Uninstall {#MyAppName}"; Tasks: startmenuicon
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\assets\stemsense.ico"; Comment: "{#MyAppDescription}"; AppUserModelID: "{#MyAppUserModelId}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "&Launch {#MyAppName} after setup completes"; WorkingDir: "{app}"; Flags: postinstall nowait skipifsilent unchecked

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
Type: filesandordirs; Name: "{app}\data\doubt_audio"
Type: filesandordirs; Name: "{app}\tmp"
Type: filesandordirs; Name: "{app}\__pycache__"
Type: files; Name: "{app}\data\stemsense.db"
Type: files; Name: "{app}\data\stemsense.db-wal"
Type: files; Name: "{app}\data\stemsense.db-shm"
Type: files; Name: "{app}\data\stemsense_teacher.db"
Type: files; Name: "{app}\data\stemsense_teacher.db-wal"
Type: files; Name: "{app}\data\stemsense_teacher.db-shm"
Type: files; Name: "{app}\data\stemsense_student.db"
Type: files; Name: "{app}\data\stemsense_student.db-wal"
Type: files; Name: "{app}\data\stemsense_student.db-shm"
Type: files; Name: "{app}\data\hardware_profile.json"
Type: files; Name: "{app}\data\launcher.log"
Type: files; Name: "{app}\data\install.log"
Type: files; Name: "{app}\*.log"
Type: dirifempty; Name: "{app}\data"
Type: dirifempty; Name: "{app}"

[Code]
var
  BootstrapLogMemo: TNewMemo;
  BootstrapDetailsBtn: TNewButton;
  BootstrapLogNote: TNewStaticText;
  BootstrapLogPath: String;
  BootstrapDetailsOpen: Boolean;

procedure UpdateDetailsVisibility(const ShowLog: Boolean);
begin
  BootstrapDetailsOpen := ShowLog;
  if Assigned(BootstrapLogMemo) then
    BootstrapLogMemo.Visible := ShowLog;
  if Assigned(BootstrapDetailsBtn) then
  begin
    if ShowLog then
      BootstrapDetailsBtn.Caption := 'Hide &details'
    else
      BootstrapDetailsBtn.Caption := 'Show &details';
  end;
end;

procedure OnDetailsButtonClick(Sender: TObject);
begin
  UpdateDetailsVisibility(not BootstrapDetailsOpen);
  if BootstrapDetailsOpen and Assigned(BootstrapLogMemo) and BootstrapLogMemo.CanFocus then
    WizardForm.ActiveControl := BootstrapLogMemo;
end;

procedure InitializeWizard();
begin
  { Native collapsible read-only log box embedded directly inside the Installing page so
    setup stays calm by default, opens on Alt+D / Show details, and stays keyboard/NVDA readable. }
  BootstrapDetailsOpen := False;

  BootstrapDetailsBtn := TNewButton.Create(WizardForm);
  BootstrapDetailsBtn.Parent := WizardForm.InstallingPage;
  BootstrapDetailsBtn.Left := WizardForm.ProgressGauge.Left;
  BootstrapDetailsBtn.Top := WizardForm.ProgressGauge.Top + WizardForm.ProgressGauge.Height + ScaleY(12);
  BootstrapDetailsBtn.Width := ScaleX(126);
  BootstrapDetailsBtn.Height := ScaleY(24);
  BootstrapDetailsBtn.Caption := 'Show &details';
  BootstrapDetailsBtn.OnClick := @OnDetailsButtonClick;
  BootstrapDetailsBtn.Visible := False;

  BootstrapLogNote := TNewStaticText.Create(WizardForm);
  BootstrapLogNote.Parent := WizardForm.InstallingPage;
  BootstrapLogNote.Left := BootstrapDetailsBtn.Left + BootstrapDetailsBtn.Width + ScaleX(10);
  BootstrapLogNote.Top := BootstrapDetailsBtn.Top + ScaleY(5);
  BootstrapLogNote.Caption := 'Full log saved to data\install.log';
  BootstrapLogNote.Visible := False;

  BootstrapLogMemo := TNewMemo.Create(WizardForm);
  BootstrapLogMemo.Parent := WizardForm.InstallingPage;
  BootstrapLogMemo.Left := WizardForm.ProgressGauge.Left;
  BootstrapLogMemo.Top := BootstrapDetailsBtn.Top + BootstrapDetailsBtn.Height + ScaleY(10);
  BootstrapLogMemo.Width := WizardForm.ProgressGauge.Width;
  BootstrapLogMemo.Height := WizardForm.InstallingPage.ClientHeight - BootstrapLogMemo.Top - ScaleY(8);
  BootstrapLogMemo.Font.Name := 'Consolas';
  BootstrapLogMemo.Font.Size := 8;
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
      WizardForm.StatusLabel.Caption := 'Step 6 of 6: Finalizing installation...';
      WizardForm.ProgressGauge.Position := 95;
    end
    else if Pos('[DONE]', Trimmed) > 0 then
    begin
      WizardForm.StatusLabel.Caption := '{#MyAppName} configuration complete.';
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
  SaveStringToFile(BootstrapLogPath, '{#MyAppName} embedded installer log' + #13#10, False);

  if Assigned(BootstrapLogMemo) then
    BootstrapLogMemo.Lines.Clear;
  if Assigned(BootstrapDetailsBtn) then
    BootstrapDetailsBtn.Visible := True;
  if Assigned(BootstrapLogNote) then
    BootstrapLogNote.Visible := True;
  UpdateDetailsVisibility(False);

  WizardForm.ProgressGauge.Min := 0;
  WizardForm.ProgressGauge.Max := 100;
  WizardForm.ProgressGauge.Position := 5;
  if WizardIsTaskSelected('skipkokoro') then
    WizardForm.StatusLabel.Caption := 'Configuring {#MyAppName} runtime (skipping Kokoro TTS)...'
  else
    WizardForm.StatusLabel.Caption := 'Configuring {#MyAppName} runtime and Kokoro TTS...';
  WizardForm.FilenameLabel.Caption := 'Starting setup inside installer (no separate console window)...';

  PsExe := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  ScriptPath := ExpandConstant('{app}\scripts\install_windows.ps1');
  Params := '-NoProfile -ExecutionPolicy Bypass -File "' + ScriptPath + '" -InstallDir "' + ExpandConstant('{app}') + '" -Edition {#MyEdition} -SkipShortcuts';
  if WizardIsTaskSelected('skipkokoro') then
    Params := Params + ' -SkipKokoro';

  Ok := ExecAndLogOutput(PsExe, Params, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode, @OnBootstrapLog);
  if (not Ok) or (ResultCode <> 0) then
  begin
    UpdateDetailsVisibility(True);
    MsgBox(
      '{#MyAppName} setup encountered an error (exit code ' + IntToStr(ResultCode) + ').' + #13#10 + #13#10 +
      'Please check the log inside this window or open:' + #13#10 + BootstrapLogPath,
      mbError, MB_OK
    );
  end;
end;
