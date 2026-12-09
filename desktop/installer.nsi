Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WordFunc.nsh"
!include "x64.nsh"
!define APP_KEY "Software\AllWeave\Build"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\AllWeaveBuild"
; One source for the user-visible product name, used by the wizard, version
; resources, Add/Remove Programs and the Start menu/desktop shortcuts.
!define PRODUCT_NAME "Build"
!define SHORTCUT_NAME "Build"

!macro RemoveManagedDirectory DIRECTORY
  StrCpy $R4 0
  ${Do}
    ClearErrors
    RMDir /r "${DIRECTORY}"
    ${IfNot} ${FileExists} "${DIRECTORY}\."
      ${Break}
    ${EndIf}
    IntOp $R4 $R4 + 1
    ; Windows may briefly retain executable mappings after the service exits.
    ${If} $R4 >= 120
      MessageBox MB_ICONSTOP "Runtime files are still in use. Close Build and try again." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
    Sleep 250
  ${Loop}
!macroend

Name "${PRODUCT_NAME} ${APP_VERSION}"
Caption "${PRODUCT_NAME} ${APP_VERSION} 安装程序"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\AllWeaveBuild"
InstallDirRegKey HKCU "${APP_KEY}" "InstallLocation"
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT_NAME}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "FileVersion" "${APP_VERSION}.0"
VIAddVersionKey "FileDescription" "${PRODUCT_NAME} installer"
VIAddVersionKey "LegalCopyright" "Build contributors"
BrandingText "${PRODUCT_NAME} · 本地 AI 编程工作台"
ShowInstDetails nevershow

; The wizard uses the same ink, off-white and blue palette as the workbench.
!define MUI_BGCOLOR "FAFAF8"
!define MUI_TEXTCOLOR "202220"
!define MUI_DIRECTORYPAGE_BGCOLOR "FAFAF8"
!define MUI_DIRECTORYPAGE_TEXTCOLOR "202220"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "icons\header.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_WELCOMEFINISHPAGE_BITMAP "icons\wizard.bmp"
!define MUI_ICON "icons\icon.ico"
!define MUI_UNICON "icons\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "安装 ${PRODUCT_NAME} ${APP_VERSION}"
!define MUI_WELCOMEPAGE_TEXT "本地优先的 AI 编程工作台。$\r$\n$\r$\n• 会话、文件、Git、终端与浏览器集中在一个工作台$\r$\n• Markdown、代码、Office 与 PDF 按格式预览$\r$\n• 文件可直接编辑，终端可选择 PowerShell、cmd 或 Bash$\r$\n$\r$\n升级会保留已有的 data、workspaces 和 workspace-roots.txt。"
!define MUI_DIRECTORYPAGE_TEXT_TOP "升级会复用当前目录，并保留已有的 data、workspaces 与 workspace-roots.txt。"
!define MUI_DIRECTORYPAGE_TEXT_DESTINATION "安装位置"
!define MUI_FINISHPAGE_TITLE "${PRODUCT_NAME} 已就绪"
!define MUI_FINISHPAGE_TEXT "${PRODUCT_NAME} ${APP_VERSION} 已安装完成。$\r$\n$\r$\n会话、工作区与模型配置保存在安装目录的 data 与 workspaces 中。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\shell\AllWeaveBuild.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动 ${PRODUCT_NAME}"
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!define MUI_INSTFILESPAGE_PROGRESSBAR colored
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "This application requires 64-bit Windows." /SD IDOK
    SetErrorLevel 1
    Quit
  ${EndIf}
  SetRegView 64
  ReadRegStr $0 HKCU "${UNINSTALL_KEY}" "DisplayVersion"
  ${If} $0 != ""
    ${VersionCompare} "$0" "${APP_VERSION}" $1
    ${If} $1 == 1
      MessageBox MB_ICONSTOP "A newer version ($0) is already installed. Downgrading is blocked to protect your data." /SD IDOK
      SetErrorLevel 1
      Quit
    ${EndIf}
  ${EndIf}
FunctionEnd

Function CloseRunningBuild
  ; Ask the running instance to close normally, then force-stop if it is still alive.
  nsExec::Exec '"$SYSDIR\taskkill.exe" /T /IM AllWeaveBuild.exe'
  Pop $0
  Sleep 1000
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM AllWeaveBuild.exe'
  Pop $0
  Sleep 800
FunctionEnd

Function CheckPrerequisites
  Call CloseRunningBuild
  ; Opening a running executable for writing fails without terminating user tasks.
  IfFileExists "$INSTDIR\AllWeaveBuild.exe" 0 check_webview
  ClearErrors
  FileOpen $0 "$INSTDIR\AllWeaveBuild.exe" a
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "Close Build before installing or upgrading." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  FileClose $0
check_webview:
  IfFileExists "$INSTDIR\shell\AllWeaveBuild.exe" 0 done_check
  ClearErrors
  FileOpen $0 "$INSTDIR\shell\AllWeaveBuild.exe" a
  ${If} ${Errors}
    SetErrorLevel 1
    Abort
  ${EndIf}
  FileClose $0
done_check:
FunctionEnd

Section "Build"
  Call CheckPrerequisites
  ; Replace the managed runtime during upgrades. User data and authorized roots persist.
  SetOutPath "$INSTDIR"
  !insertmacro RemoveManagedDirectory "$INSTDIR\runtime"
  SetOverwrite on
  File /r "${PAYLOAD}\runtime"
  !insertmacro RemoveManagedDirectory "$INSTDIR\shell"
  File /r "${PAYLOAD}\shell"
  Delete "$INSTDIR\AllWeaveBuild.exe"
  File "${PAYLOAD}\LICENSE"
  File "${PAYLOAD}\README.txt"
  File "${PAYLOAD}\version.txt"
  SetOverwrite off
  File "${PAYLOAD}\workspace-roots.txt"
  SetOverwrite on
  CreateDirectory "$INSTDIR\workspaces"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${APP_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\shell\AllWeaveBuild.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  CreateShortcut "$SMPROGRAMS\${SHORTCUT_NAME}.lnk" "$INSTDIR\shell\AllWeaveBuild.exe"
  CreateShortcut "$DESKTOP\${SHORTCUT_NAME}.lnk" "$INSTDIR\shell\AllWeaveBuild.exe"
SectionEnd

Function un.CloseRunningBuild
  nsExec::Exec '"$SYSDIR\taskkill.exe" /T /IM AllWeaveBuild.exe'
  Pop $0
  Sleep 1000
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM AllWeaveBuild.exe'
  Pop $0
  Sleep 800
FunctionEnd

Function un.onInit
  SetRegView 64
  Call un.CloseRunningBuild
  ClearErrors
  FileOpen $0 "$INSTDIR\shell\AllWeaveBuild.exe" a
  ${IfNot} ${Errors}
    FileClose $0
  ${Else}
    MessageBox MB_ICONSTOP "Close Build before uninstalling." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

Section "Uninstall"
  !insertmacro RemoveManagedDirectory "$INSTDIR\shell"
  !insertmacro RemoveManagedDirectory "$INSTDIR\runtime"
  !insertmacro RemoveManagedDirectory "$INSTDIR\webview2-runtime"
  Delete "$INSTDIR\AllWeaveBuild.exe"
  Delete "$INSTDIR\LICENSE"
  Delete "$INSTDIR\README.txt"
  Delete "$INSTDIR\version.txt"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
  Delete "$DESKTOP\${SHORTCUT_NAME}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  DeleteRegKey HKCU "${APP_KEY}"
  ; Keep data, workspaces and workspace-roots.txt, including after uninstall.
  RMDir "$INSTDIR"
SectionEnd
