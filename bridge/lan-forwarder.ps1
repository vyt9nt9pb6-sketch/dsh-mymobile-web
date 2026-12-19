<#
.SYNOPSIS
    用户态 TCP 转发器：监听 0.0.0.0:38081，转发到 127.0.0.1:38080。
    无需管理员（替代 netsh portproxy）。绑定 0.0.0.0 因此与本机 IP 无关。
    使用 .NET 原生异步 Stream.CopyToAsync，稳定支持高并发（手机一次加载几十个 API）。
#>
[CmdletBinding()]
param(
    [int]$ListenPort = 38081,
    [int]$TargetPort = 38080,
    [string]$TargetHost = '127.0.0.1'
)

$ErrorActionPreference = 'Stop'
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $ListenPort)
$listener.Start()
Write-Host "[forwarder] listening 0.0.0.0:$ListenPort -> ${TargetHost}:$TargetPort"

# 每个连接：异步双向 CopyToAsync，两个 Task 完成后关闭
$pump = {
    param($client)
    try {
        $up = New-Object System.Net.Sockets.TcpClient
        $up.ConnectAsync($TargetHost, $TargetPort).GetAwaiter().GetResult()
        $cs = $client.GetStream(); $us = $up.GetStream()
        $t1 = $cs.CopyToAsync($us)
        $t2 = $us.CopyToAsync($cs)
        [System.Threading.Tasks.Task]::WaitAll(@($t1, $t2))
    } catch {
    } finally {
        try { $client.Close() } catch {}
        try { if ($up) { $up.Close() } } catch {}
    }
}

try {
    while ($true) {
        $client = $listener.AcceptTcpClient()
        # 用线程池调度，避免每次开 runspace
        [System.Threading.ThreadPool]::QueueUserWorkItem(
            [System.Threading.WaitCallback]$pump, $client) | Out-Null
    }
} finally {
    $listener.Stop()
}
