# Пересборка dist/qazflow_web_demo.html без Python: берёт данные смен (window.QF_DATA) из прежней сборки
# и подставляет текущие web/index.html, web/styles.css, web/app.js, шрифты и tools/web_demo_shim.js.
# Логика повторяет tools/build_web_demo.py. Если Python есть — используйте его (он пересчитывает данные).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$enc = New-Object System.Text.UTF8Encoding($false)
$distPath = Join-Path $root 'dist\qazflow_web_demo.html'
$old = [IO.File]::ReadAllText($distPath, $enc)
$i = $old.IndexOf('<script>window.QF_DATA=')
$j = $old.IndexOf('</script>', $i)
$dataBlock = $old.Substring($i, $j - $i + 9)

$shim = [IO.File]::ReadAllText((Join-Path $root 'tools\web_demo_shim.js'), $enc)
$appjs = [IO.File]::ReadAllText((Join-Path $root 'web\app.js'), $enc)
$appjs = $appjs.Replace('location.hash.slice(2)', "location.hash.replace(/^#\/?/, '')").Replace("'#/'", "'#'")
$appjs = $appjs.Replace('href="#/', 'href="#').Replace("location.hash = '#/", "location.hash = '#")
$css = [IO.File]::ReadAllText((Join-Path $root 'web\styles.css'), $enc)
$css = [regex]::Replace($css, 'url\("/fonts/([^"]+)"\)', {
  param($m) 'url("data:font/woff2;base64,' + [Convert]::ToBase64String([IO.File]::ReadAllBytes((Join-Path $root ('web\fonts\' + $m.Groups[1].Value)))) + '")' })
$html = [IO.File]::ReadAllText((Join-Path $root 'web\index.html'), $enc)
$html = [regex]::Replace($html, '\s*<link rel="preload"[^>]*>', '')
$banner = '<div class="demo-banner">Веб-демо QazFlow AI: работает без сервера. Расчёты выполнены Python-модулем проекта; экран мастера, AI-классификация, Copilot и эмулятор работают в браузере. Импорт файлов и печать — в локальной версии (python run.py).</div>'
$html = $html.Replace('<link rel="stylesheet" href="/styles.css">', "<style>$css</style>")
$html = $html.Replace('<main id="view"', "$banner`n    <main id=`"view`"")
$html = $html.Replace('<script src="/app.js"></script>', "$dataBlock`n<script>$shim</script>`n<script>$appjs</script>")
[IO.File]::WriteAllText($distPath, $html, $enc)
"{0} {1} KB" -f $distPath, [math]::Round($html.Length / 1024)
