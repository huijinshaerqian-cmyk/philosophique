# StudyReader 启动脚本
# 打印本机访问地址与局域网平板访问地址，然后运行 npm run dev

$ErrorActionPreference = 'Stop'

$ApiPort = if ($env:PORT) { $env:PORT } else { '3456' }
$WebPort = '5173'

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  StudyReader 学习阅读器 启动中...' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host ''
Write-Host '本机访问地址:' -ForegroundColor Green
Write-Host "  http://localhost:$WebPort" -ForegroundColor Green
Write-Host "  http://127.0.0.1:$WebPort (前端)" -ForegroundColor Green
Write-Host "  http://127.0.0.1:$ApiPort/api/info (API)" -ForegroundColor Green
Write-Host ''

$LanIps = @()
try {
    $LanIps = [System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
        Where-Object { $_.OperationalStatus -eq 'Up' } |
        ForEach-Object { $_.GetIPProperties().UnicastAddresses } |
        Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' } |
        Where-Object { $_.Address.IPAddressToString -notlike '127.*' -and $_.Address.IPAddressToString -notlike '169.254.*' } |
        ForEach-Object { $_.Address.IPAddressToString } |
        Select-Object -Unique
} catch {
    $LanIps = @()
}

if ($LanIps -and $LanIps.Count -gt 0) {
    Write-Host '局域网平板/手机访问地址:' -ForegroundColor Yellow
    foreach ($ip in $LanIps) {
        Write-Host "  前端: http://$ip`:$WebPort" -ForegroundColor Yellow
        Write-Host "  API : http://$ip`:$ApiPort" -ForegroundColor Yellow
    }
} else {
    Write-Host '未检测到局域网 IP（请确认已连接到 Wi-Fi / 局域网）。' -ForegroundColor DarkYellow
}
Write-Host ''
Write-Host '按 Ctrl+C 停止服务。' -ForegroundColor DarkGray
Write-Host ''

npm run dev
