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
runner = Path(os.environ.get('LOCALAPPDATA','')) / 'DailyScanHybrid' / 'Run-Hybrid.ps1'
process = QProcess(window)
def command(mode):
    if process.state() != QProcess.ProcessState.NotRunning or not runner.is_file():
        return
    process.start('powershell.exe',['-NoProfile','-File',str(runner),'-Mode',mode])
def completed(code, _status):
    try:
        if code != 0: raise ValueError()
        data=json.loads(bytes(process.readAllStandardOutput()))
        label.setText('Mode: '+data['preference']+' | Active: '+(data.get('active') or 'Idle').upper())
    except (ValueError,KeyError):
        label.setText('Coordinator unavailable | Website remains available')
    process.readAllStandardError()
process.finished.connect(completed)
process.errorOccurred.connect(lambda _: label.setText('Coordinator unavailable'))
for mode in ('AUTO','PC','CLOUD'):
    action=bar.addAction(mode,lambda checked=False,m=mode:command(m))
    action.setEnabled(runner.is_file())
timer=QTimer(window)
timer.timeout.connect(lambda:command('status'))
timer.start(15000)
command('status')
view.setUrl(QUrl('https://scan-k7m4q9.pages.dev/'))
window.showMaximized()
sys.exit(app.exec())
