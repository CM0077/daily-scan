import sys, os, json
from pathlib import Path
from PySide6.QtCore import QUrl, QProcess, QTimer
from PySide6.QtWidgets import QApplication, QMainWindow, QToolBar, QLabel
from PySide6.QtWebEngineCore import QWebEngineProfile, QWebEnginePage
from PySide6.QtWebEngineWidgets import QWebEngineView

app = QApplication(sys.argv)
app.setApplicationName('Daily Scan')
window = QMainWindow()
window.setWindowTitle('Daily Scan')
window.resize(1400, 900)
# Off-the-record profile: do not persist private dashboard credentials or cache.
profile = QWebEngineProfile(window)
view = QWebEngineView(window)
page = QWebEnginePage(profile, view)
view.setPage(page)
window.setCentralWidget(view)
bar = QToolBar('Navigation', window)
bar.setMovable(False)
window.addToolBar(bar)
bar.addAction('Home', lambda: view.setUrl(QUrl('https://scan-k7m4q9.pages.dev/')))
bar.addAction('Back', view.back)
bar.addAction('Refresh', view.reload)
bar.addSeparator()
label = QLabel('Website mode | Coordinator not configured')
bar.addWidget(label)
root = Path(os.environ.get('LOCALAPPDATA','')) / 'DailyScanHybrid'
python = root / 'venv' / 'Scripts' / 'python.exe'
host = root / 'supervisor' / 'ops' / 'pc-runner' / 'windows_host.py'
runner = root / 'Run-Hybrid.ps1'
native = python.is_file() and host.is_file() and (root / 'state' / 'config.dpapi').is_file()
configured = native or (runner.is_file() and (root / 'coordinator.xml').is_file())
process = QProcess(window)
def command(mode):
    if process.state() != QProcess.ProcessState.NotRunning or not configured:
        return
    if native:
        process.start(str(python), ['-B', str(host), mode])
        return
    process.start('powershell.exe' ,['-NoProfile','-File',str(runner),'-Mode',mode])
def completed(code, _status):
    try:
        if code != 0: raise ValueError()
        data=json.loads(bytes(process.readAllStandardOutput()))
        if 'enabled' not in data:
            QTimer.singleShot(100, lambda:command('status'))
            return
        state = (data.get('active') or 'Idle').upper() if data['enabled'] else 'Hybrid disabled'
        label.setText('Preference: '+data['preference']+' | '+state)
    except (ValueError,KeyError):
        label.setText('Coordinator unavailable | Website remains available')
    process.readAllStandardError()
process.finished.connect(completed)
process.errorOccurred.connect(lambda _: label.setText('Coordinator unavailable'))
for mode in ('AUTO','PC','CLOUD'):
    action=bar.addAction(mode,lambda checked=False,m=mode:command(m))
    action.setEnabled(configured)
timer=QTimer(window)
timer.timeout.connect(lambda:command('status'))
timer.start(15000)
command('status')
view.setUrl(QUrl('https://scan-k7m4q9.pages.dev/'))
window.showMaximized()
sys.exit(app.exec())
